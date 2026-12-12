package docs

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) ProjectAreas(ctx context.Context, org, project entity.ID, at time.Time) ([]entity.DocumentArea, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
 SELECT DISTINCT a.area_id,n.area_kind
 FROM org.project_area a JOIN normalize.area n USING (organization_id,area_id)
 WHERE a.organization_id=$1 AND a.project_id=$2 AND a.superseded_seq IS NULL
 AND a.valid @> $3::timestamptz AND n.area_kind IN ('repository','wiki_space')
 ORDER BY a.area_id`, org, project, at)
	if err != nil {
		return nil, fmt.Errorf("docs: project areas: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[entity.DocumentArea])
}

// GitSnapshot selects the latest active default-branch scan of the repository.
func (r *Repo) GitSnapshot(ctx context.Context, org, area entity.ID) (string, error) {
	var sha string
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT COALESCE((SELECT run.sha `+snapshotSource+`), '')`, org, area).Scan(&sha)
	if err != nil {
		return "", fmt.Errorf("docs: read snapshot: %w", err)
	}
	return sha, nil
}

const snapshotSource = `
 FROM change.cloud_source cs
 JOIN change.cloud_run run ON (run.organization_id,run.id)=(cs.organization_id,cs.document_run_id)
 JOIN change.check_execution e ON (e.organization_id,e.project_id)=(cs.organization_id,cs.project_id) AND e.mode='cloud'
 JOIN connect.connection_scope s ON (s.organization_id,s.id)=(cs.organization_id,cs.scope_id) AND s.status='active'
 JOIN connect.connection c ON (c.organization_id,c.id)=(s.organization_id,s.connection_id) AND c.status='active'
 JOIN org.project_area a ON (a.organization_id,a.project_id,a.area_id)=(cs.organization_id,cs.project_id,s.area_id)
 WHERE cs.organization_id=$1 AND s.area_id=$2 AND a.superseded_seq IS NULL AND a.valid @> now()
 ORDER BY cs.document_run_id DESC LIMIT 1`

func (r *Repo) GitInventory(ctx context.Context, org, area entity.ID, seq int64) ([]entity.DocumentVersion, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
 WITH snapshot AS (SELECT run.sha,cs.document_paths `+snapshotSource+`)
 SELECT o.id AS document_id, p.key AS path,s.sha AS version_ref,p.value AS format,
 COALESCE(v.title,'') AS title, 'known' AS acl_state,COALESCE(rv.web_url,'') AS repository_url,
 i.provider,i.instance_key,COALESCE(rv.path,'') AS project_path
 FROM snapshot s CROSS JOIN LATERAL jsonb_each_text(s.document_paths) p
 JOIN normalize.source_object a ON a.organization_id=$1 AND a.id=$2
 JOIN connect.source_instance i ON (i.organization_id,i.id)=(a.organization_id,a.instance_id)
 JOIN normalize.source_object o ON o.organization_id=a.organization_id AND o.instance_id=a.instance_id
 AND o.object_kind='document' AND o.native_ns=a.native_id AND o.native_id=p.key
 LEFT JOIN normalize.repository_version rv ON rv.organization_id=a.organization_id AND rv.repository_id=a.id AND rv.superseded_seq IS NULL
 LEFT JOIN normalize.document_version v ON v.organization_id=o.organization_id AND v.document_id=o.id AND v.version_ref=s.sha
 WHERE o.first_known_seq <= $3 AND NOT o.restricted AND o.deleted_at IS NULL
 AND (v.id IS NULL OR v.acl_state='known')`, org, area, seq)
	if err != nil {
		return nil, fmt.Errorf("docs: git inventory: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByNameLax[entity.DocumentVersion])
}
