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

// TaskReadinessDeployments matches only eligible deployment evidence in the authorized source areas.
func (r *Repo) TaskReadinessDeployments(ctx context.Context, org, project entity.ID, areas []entity.ID, keys []entity.TaskReadinessChange, at time.Time, exposure string, focus *entity.DemoVersion, limit int) ([]entity.TaskReadinessDeployment, error) {
	requestedAreas := make([]uuid.UUID, len(areas))
	for i, area := range areas {
		requestedAreas[i] = uuid.UUID(area)
	}
	wanted, err := json.Marshal(keys)
	if err != nil {
		return nil, fmt.Errorf("encode task release readiness changes: %w", err)
	}
	var service *uuid.UUID
	var environment, revision string
	if focus != nil {
		service = new(uuid.UUID(focus.ServiceID))
		revision = focus.Revision
		if exposure == "demo" {
			environment = focus.Environment
		}
	}
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `WITH requested AS (
    SELECT * FROM jsonb_to_recordset($5::jsonb) AS wanted(
        mr_id uuid, area_id uuid, service_id uuid, sha text, demo_from timestamptz, production_from timestamptz)
), matches AS (
    SELECT w.mr_id, w.area_id, w.service_id, o.fact->>'environment' AS environment,
        COALESCE(NULLIF(o.fact->'deployment'->>'source_sha', ''), w.sha) AS revision,
        o.fact->>'source_url' AS source_url, o.occurred_at, o.source, o.external_id
    FROM normalize.production_observation o
    CROSS JOIN LATERAL jsonb_to_recordset(o.fact->'deployment'->'changes') AS change(area_id uuid, sha text)
    JOIN requested w ON (w.area_id, w.sha) = (change.area_id, change.sha)
        AND w.service_id = (o.fact->'deployment'->>'service_id')::uuid
        AND o.occurred_at >= CASE WHEN $6='demo' THEN w.demo_from ELSE w.production_from END
    WHERE o.organization_id=$1 AND o.project_id=$2 AND o.area_ids <@ $3::uuid[]
        AND o.kind='deployment' AND o.fact->>'exposure'=$6 AND o.fact->'deployment'->>'status'='succeeded'
        AND o.occurred_at <= $4 AND o.observed_at <= $4 AND o.imported_at <= $4
        AND ($7::uuid IS NULL OR w.service_id=$7)
        AND ($8='' OR o.fact->>'environment'=$8)
        AND ($9='' OR o.fact->'deployment'->>'source_sha'=$9)
), versions AS (
    SELECT DISTINCT ON (service_id, environment, revision) * FROM matches
    ORDER BY service_id, environment, revision, occurred_at DESC, source, external_id, mr_id, area_id
)
SELECT mr_id, area_id, service_id, environment, revision, source_url, occurred_at
FROM versions ORDER BY occurred_at DESC, service_id, environment, revision LIMIT $10`,
		uuid.UUID(org), uuid.UUID(project), requestedAreas, at, wanted, exposure, service, environment, revision, limit)
	if err != nil {
		return nil, fmt.Errorf("read task release readiness deployments: %w", err)
	}
	defer rows.Close()
	var out []entity.TaskReadinessDeployment
	for rows.Next() {
		var mr, area, service uuid.UUID
		var deployment entity.TaskReadinessDeployment
		if err := rows.Scan(&mr, &area, &service, &deployment.Environment, &deployment.Revision, &deployment.SourceURL, &deployment.OccurredAt); err != nil {
			return nil, err
		}
		deployment.MRID, deployment.AreaID, deployment.ServiceID = entity.ID(mr), entity.ID(area), entity.ID(service)
		out = append(out, deployment)
	}
	return out, rows.Err()
}

// TaskDemoFeedback reads the comments on one fully qualified demo revision.
func (r *Repo) TaskDemoFeedback(ctx context.Context, org, project, task entity.ID, version entity.DemoVersion, limit int) ([]entity.TaskDemoFeedback, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT f.id, f.author_id, u.display_name, f.created_at, f.body
FROM org.task_demo_feedback f
JOIN org.app_user u ON (u.organization_id, u.id) = (f.organization_id, f.author_id)
WHERE f.organization_id=$1 AND f.project_id=$2 AND f.task_id=$3 AND f.service_id=$4 AND f.environment=$5 AND f.revision=$6
ORDER BY f.created_at DESC, f.id DESC LIMIT $7`, uuid.UUID(org), uuid.UUID(project), uuid.UUID(task), uuid.UUID(version.ServiceID), version.Environment, version.Revision, limit)
	if err != nil {
		return nil, fmt.Errorf("read task demo feedback: %w", err)
	}
	defer rows.Close()
	var out []entity.TaskDemoFeedback
	for rows.Next() {
		feedback := entity.TaskDemoFeedback{DemoVersion: version}
		var id, author uuid.UUID
		if err := rows.Scan(&id, &author, &feedback.AuthorName, &feedback.CreatedAt, &feedback.Body); err != nil {
			return nil, err
		}
		feedback.ID, feedback.AuthorID = entity.ID(id), entity.ID(author)
		out = append(out, feedback)
	}
	return out, rows.Err()
}

// InsertTaskDemoFeedback returns the saved row on an identical replay of a request.
func (r *Repo) InsertTaskDemoFeedback(ctx context.Context, org, project, task, idempotencyKey entity.ID, feedback entity.TaskDemoFeedback) (entity.TaskDemoFeedback, error) {
	db := postgres.Conn(ctx, r.pool)
	_, err := db.Exec(ctx, `INSERT INTO org.task_demo_feedback
    (organization_id, id, project_id, task_id, service_id, environment, revision, body, author_id, created_at, idempotency_key)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
ON CONFLICT (organization_id, author_id, idempotency_key) DO NOTHING`,
		uuid.UUID(org), uuid.UUID(feedback.ID), uuid.UUID(project), uuid.UUID(task), uuid.UUID(feedback.ServiceID), feedback.Environment,
		feedback.Revision, feedback.Body, uuid.UUID(feedback.AuthorID), feedback.CreatedAt, uuid.UUID(idempotencyKey))
	if err != nil {
		return entity.TaskDemoFeedback{}, fmt.Errorf("insert task demo feedback: %w", err)
	}
	var id uuid.UUID
	var created time.Time
	err = db.QueryRow(ctx, `SELECT f.id, u.display_name, f.created_at
FROM org.task_demo_feedback f
JOIN org.app_user u ON (u.organization_id, u.id) = (f.organization_id, f.author_id)
WHERE f.organization_id=$1 AND f.author_id=$2 AND f.idempotency_key=$3
    AND f.project_id=$4 AND f.task_id=$5 AND f.service_id=$6 AND f.environment=$7 AND f.revision=$8 AND f.body=$9`,
		uuid.UUID(org), uuid.UUID(feedback.AuthorID), uuid.UUID(idempotencyKey), uuid.UUID(project), uuid.UUID(task), uuid.UUID(feedback.ServiceID),
		feedback.Environment, feedback.Revision, feedback.Body).Scan(&id, &feedback.AuthorName, &created)
	if errors.Is(err, pgx.ErrNoRows) {
		return entity.TaskDemoFeedback{}, entity.ErrStateConflict
	}
	if err != nil {
		return entity.TaskDemoFeedback{}, fmt.Errorf("read saved task demo feedback: %w", err)
	}
	feedback.ID, feedback.CreatedAt = entity.ID(id), created
	return feedback, nil
}
