package view

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) ProductionServices(ctx context.Context, org, project entity.ID, at time.Time) ([]entity.ProductionService, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT s.id, s.name, array_agg(DISTINCT c.repository_area_id ORDER BY c.repository_area_id)
FROM org.service s
JOIN org.component c ON (c.organization_id,c.service_id) = (s.organization_id,s.id)
JOIN normalize.area a ON (a.organization_id,a.area_id) = (c.organization_id,c.repository_area_id) AND a.area_kind = 'repository'
LEFT JOIN org.project_area p ON p.organization_id = c.organization_id AND p.area_id = c.repository_area_id
    AND p.project_id = $2 AND p.superseded_seq IS NULL AND p.valid @> $3::timestamptz
WHERE s.organization_id = $1 AND c.superseded_seq IS NULL AND c.status = 'confirmed'
GROUP BY s.id, s.name HAVING bool_and(p.id IS NOT NULL) ORDER BY s.id`, uuid.UUID(org), uuid.UUID(project), at)
	if err != nil {
		return nil, fmt.Errorf("read production service areas: %w", err)
	}
	defer rows.Close()
	var out []entity.ProductionService
	for rows.Next() {
		var id uuid.UUID
		var name string
		var areas []uuid.UUID
		if err := rows.Scan(&id, &name, &areas); err != nil {
			return nil, err
		}
		item := entity.ProductionService{ID: entity.ID(id), Name: name}
		for _, area := range areas {
			item.Areas = append(item.Areas, entity.ID(area))
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *Repo) ImportProduction(ctx context.Context, org, project, actor entity.ID, at time.Time, writes []entity.ProductionWrite) error {
	db := postgres.Conn(ctx, r.pool)
	for i := range writes {
		write := &writes[i]
		fact := &write.Observation
		payload, err := json.Marshal(fact)
		if err != nil {
			return err
		}
		areas := make([]uuid.UUID, len(write.Areas))
		for i, area := range write.Areas {
			areas[i] = uuid.UUID(area)
		}
		tag, err := db.Exec(ctx, `INSERT INTO normalize.production_observation AS current
 (organization_id, project_id, source, external_id, kind, occurred_at, observed_at, imported_at, imported_by, area_ids, fact)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
 ON CONFLICT (organization_id,project_id,kind,source,external_id) DO UPDATE SET
    occurred_at=EXCLUDED.occurred_at, observed_at=EXCLUDED.observed_at,
    imported_at=CASE WHEN current.fact=EXCLUDED.fact THEN current.imported_at ELSE EXCLUDED.imported_at END,
    imported_by=CASE WHEN current.fact=EXCLUDED.fact THEN current.imported_by ELSE EXCLUDED.imported_by END,
    area_ids=EXCLUDED.area_ids, fact=EXCLUDED.fact
 WHERE current.area_ids <@ EXCLUDED.area_ids AND current.observed_at <= EXCLUDED.observed_at
   AND current.fact->>'exposure' = EXCLUDED.fact->>'exposure'
   AND (current.observed_at < EXCLUDED.observed_at OR current.fact=EXCLUDED.fact)`,
			uuid.UUID(org), uuid.UUID(project), fact.Source, fact.ExternalID, fact.Kind(), fact.OccurredAt,
			fact.ObservedAt, at, uuid.UUID(actor), areas, payload)
		if err != nil {
			return fmt.Errorf("write production observation: %w", err)
		}
		if tag.RowsAffected() == 0 {
			return &entity.ValidationError{Fields: []entity.FieldError{{Field: "/observations", Code: entity.FieldNotAllowedValue, Detail: "observation revision conflicts with existing history"}}}
		}
	}
	return nil
}

func (r *Repo) ProductionObservations(ctx context.Context, org, project entity.ID, allowed []entity.ID, query entity.ProjectCITimeQuery) ([]entity.ProductionObservation, error) {
	areas := make([]uuid.UUID, len(allowed))
	for i, area := range allowed {
		areas[i] = uuid.UUID(area)
	}
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT fact FROM normalize.production_observation
WHERE organization_id=$1 AND project_id=$2 AND area_ids <@ $3::uuid[] AND occurred_at < $5 AND fact->>'exposure'='production'
AND (kind='deployment' OR (occurred_at >= $4 OR (fact->'incident'->>'recovered_at')::timestamptz >= $4))
ORDER BY occurred_at, source, external_id`, uuid.UUID(org), uuid.UUID(project), areas, query.From, query.To)
	if err != nil {
		return nil, fmt.Errorf("read production observations: %w", err)
	}
	defer rows.Close()
	var out []entity.ProductionObservation
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var fact entity.ProductionObservation
		if err := json.Unmarshal(raw, &fact); err != nil {
			return nil, err
		}
		out = append(out, fact)
	}
	return out, rows.Err()
}

func (r *Repo) TaskProductionRelease(ctx context.Context, org, project entity.ID, allowed []entity.ID, keys []entity.TaskProductionKey, q entity.ProjectCITimeQuery) (*entity.TaskProductionRelease, error) {
	areas := make([]uuid.UUID, len(allowed))
	for i, area := range allowed {
		areas[i] = uuid.UUID(area)
	}
	wanted, err := json.Marshal(keys)
	if err != nil {
		return nil, fmt.Errorf("encode task production keys: %w", err)
	}
	var mr uuid.UUID
	var out entity.TaskProductionRelease
	err = postgres.Conn(ctx, r.pool).QueryRow(ctx, `WITH requested AS (
 SELECT * FROM jsonb_to_recordset($6::jsonb) AS wanted(mr_id uuid, area_id uuid, service_id uuid, sha text, not_before timestamptz)
)
SELECT w.mr_id, w.sha, o.fact->>'environment', o.occurred_at, o.fact->>'source_url',
 (o.fact->'deployment'->>'rolled_back')::boolean,
 (SELECT jsonb_agg(jsonb_build_object('title',i.fact->'incident'->>'title','occurred_at',i.occurred_at,
   'source_url',i.fact->>'source_url','recovered_at',i.fact->'incident'->>'recovered_at') ORDER BY i.occurred_at,i.source,i.external_id)
  FROM normalize.production_observation i
  WHERE i.organization_id=$1 AND i.project_id=$2 AND i.area_ids <@ $3::uuid[]
  AND i.kind='incident' AND i.fact->>'exposure'='production' AND i.fact->>'environment'=o.fact->>'environment'
  AND i.fact->'incident'->>'signal'='incident'
  AND (i.fact->'incident'->'service_ids') ? (o.fact->'deployment'->>'service_id')
  AND i.occurred_at>=o.occurred_at AND i.occurred_at<$5 AND i.observed_at<=$5 AND i.imported_at<=$5
  AND i.fact->'incident'->'confirmed_deployment'->>'source'=o.source
  AND i.fact->'incident'->'confirmed_deployment'->>'external_id'=o.external_id)
FROM normalize.production_observation o
CROSS JOIN LATERAL jsonb_to_recordset(o.fact->'deployment'->'changes') AS change(area_id uuid, sha text)
JOIN requested w ON (w.area_id, w.sha) = (change.area_id, change.sha)
    AND w.service_id = (o.fact->'deployment'->>'service_id')::uuid AND o.occurred_at >= w.not_before
WHERE o.organization_id=$1 AND o.project_id=$2 AND o.area_ids <@ $3::uuid[]
    AND o.kind='deployment' AND o.fact->>'exposure'='production' AND o.fact->'deployment'->>'status'='succeeded'
    AND o.occurred_at >= $4 AND o.occurred_at < $5 AND o.observed_at <= $5 AND o.imported_at <= $5
ORDER BY o.occurred_at, o.source, o.external_id, w.mr_id, w.sha LIMIT 1`,
		uuid.UUID(org), uuid.UUID(project), areas, q.From, q.To, wanted).Scan(&mr, &out.SHA, &out.Environment, &out.OccurredAt, &out.SourceURL, &out.RolledBack, &out.Incidents)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read exact task production release: %w", err)
	}
	out.MRID = entity.ID(mr)
	return &out, nil
}
