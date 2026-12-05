package ingest

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// An unbound area can be imported without a connection. Connected areas require an explicit project link.
const _factImportInScope = `
WITH requested AS (
    SELECT * FROM unnest($5::text[], $6::text[], $7::text[])
        AS k(kind, native_ns, native_id)
), instance AS (
    SELECT id FROM connect.source_instance
    WHERE organization_id = $1
        AND provider = $3 AND instance_key = $4
), objects AS (
    SELECT o.id, o.current_area_id, o.object_kind
    FROM normalize.source_object o
    JOIN instance i ON i.id = o.instance_id
    JOIN requested k ON k.kind = o.object_kind AND k.native_ns = o.native_ns AND k.native_id = o.native_id
    WHERE o.organization_id = $1
), targets AS (
    SELECT COALESCE(o.current_area_id, o.id) AS area_id FROM objects o
    UNION
    SELECT r.current_area_id
    FROM objects o
    JOIN normalize.ci_attempt_version a ON a.organization_id = $1
        AND a.attempt_id = o.id AND a.superseded_seq IS NULL
    JOIN normalize.source_object r ON r.organization_id = a.organization_id AND r.id = a.run_id
    WHERE o.object_kind = 'ci_attempt' AND r.current_area_id IS NOT NULL
    UNION
    SELECT s.area_id
    FROM connect.connection_scope s
    JOIN instance i ON i.id = s.instance_id
    JOIN requested k ON k.kind = s.scope_kind AND k.native_ns = '' AND k.native_id = s.native_scope_id
    WHERE s.organization_id = $1 AND (s.area_id IS NOT NULL OR s.status = 'active')
), links AS (
    SELECT p.project_id, p.area_id
    FROM org.project_area p JOIN targets t ON t.area_id = p.area_id
    WHERE p.organization_id = $1 AND p.superseded_seq IS NULL
        AND p.valid @> $8::timestamptz
)
SELECT NOT EXISTS (
    SELECT 1 FROM targets t
    WHERE NOT EXISTS (SELECT 1 FROM links p WHERE p.area_id = t.area_id AND p.project_id = $2)
        AND (t.area_id IS NULL
             OR EXISTS (SELECT 1 FROM links p WHERE p.area_id = t.area_id)
             OR EXISTS (SELECT 1 FROM connect.connection_scope s
                        WHERE s.organization_id = $1 AND s.area_id = t.area_id))
);
`

// FactImportInScope checks known area bindings in the package's organization and source instance.
func (r *Repo) FactImportInScope(ctx context.Context, orgID, projectID entity.ID, provider entity.Provider, instanceKey string,
	keys []entity.ObjectKey, at time.Time,
) (bool, error) {
	kinds, namespaces, nativeIDs := make([]string, len(keys)), make([]string, len(keys)), make([]string, len(keys))
	for i, key := range keys {
		kinds[i], namespaces[i], nativeIDs[i] = key.ObjectKind, key.NativeNS, key.NativeID
	}
	var allowed bool
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, _factImportInScope, uuid.UUID(orgID), uuid.UUID(projectID),
		string(provider), instanceKey, kinds, namespaces, nativeIDs, at).Scan(&allowed)
	if err != nil {
		return false, fmt.Errorf("ingest: check fact import scope: %w", err)
	}
	return allowed, nil
}

func (r *Repo) SprintImportInScope(ctx context.Context, org, project entity.ID, instance string, teams []entity.ID, at time.Time) (bool, error) {
	const query = `
SELECT EXISTS (
    SELECT 1 FROM org.project_area p
    JOIN normalize.source_object a ON a.organization_id = p.organization_id AND a.id = p.area_id
    JOIN connect.source_instance i ON i.organization_id = a.organization_id AND i.id = a.instance_id
    WHERE p.organization_id = $1 AND p.project_id = $2 AND p.superseded_seq IS NULL AND p.valid @> $5::timestamptz
      AND a.object_kind = 'tracker_project' AND a.native_id = $2::uuid::text
      AND i.provider = 'universal' AND i.instance_key = $3
) AND NOT EXISTS (
    SELECT 1 FROM unnest($4::uuid[]) AS wanted(team_id)
    WHERE NOT EXISTS (
        SELECT 1 FROM org.team_project p WHERE p.organization_id = $1 AND p.project_id = $2
          AND p.team_id = wanted.team_id AND p.superseded_seq IS NULL AND p.valid @> $5::timestamptz
    )
)`
	ids := make([]uuid.UUID, len(teams))
	for i, team := range teams {
		ids[i] = uuid.UUID(team)
	}
	var allowed bool
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, query, uuid.UUID(org), uuid.UUID(project), instance, ids, at).Scan(&allowed)
	if err != nil {
		return false, fmt.Errorf("ingest: check sprint import scope: %w", err)
	}
	return allowed, nil
}
