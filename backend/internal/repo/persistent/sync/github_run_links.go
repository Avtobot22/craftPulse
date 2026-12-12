package sync

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// GitHubRunCandidates selects re-reads only. The adapter and normalization
// still have to establish the association using fresh evidence from GitHub.
func (r *Repo) GitHubRunCandidates(ctx context.Context, org, scope entity.ID, limit int) ([]entity.SyncHistoryJob, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
 WITH active AS (
 SELECT s.organization_id,s.connection_id,s.area_id,s.instance_id
 FROM connect.connection_scope s
 JOIN connect.connection c ON (c.organization_id,c.id)=(s.organization_id,s.connection_id)
 JOIN connect.source_instance i ON (i.organization_id,i.id)=(c.organization_id,c.instance_id)
 WHERE s.organization_id=$1 AND s.id=$2 AND s.status='active' AND s.scope_kind='repository'
 AND c.status='active' AND NOT c.sync_paused AND (c.paused_until IS NULL OR c.paused_until<=now())
 AND c.adapter_kind='builtin' AND i.provider='github'
 )
 SELECT a.connection_id,run.native_id
 FROM active a
 JOIN normalize.ci_run_version v ON (v.organization_id,v.area_id)=(a.organization_id,a.area_id)
 JOIN normalize.source_object run ON (run.organization_id,run.id)=(v.organization_id,v.run_id)
 JOIN ingest.receipt rc ON (rc.organization_id,rc.id)=(v.organization_id,v.receipt_id)
 WHERE v.superseded_seq IS NULL AND v.mr_id IS NULL AND v.source_mr_native_id IS NULL
 AND v.trigger_source='pull_request' AND v.sha<>'' AND v.ref_name<>''
 AND rc.connection_id=a.connection_id AND rc.scope_id=$2 AND rc.schema_id='ci_runs'
 AND run.instance_id=a.instance_id AND run.current_area_id=a.area_id AND run.deleted_at IS NULL
 AND run.native_ns='' AND run.object_kind='ci_run'
 AND NOT EXISTS(SELECT FROM link.edge e WHERE e.organization_id=v.organization_id
   AND e.to_object_id=v.run_id AND e.link_type='mr_run' AND e.superseded_seq IS NULL)
 AND NOT EXISTS(SELECT FROM public.river_job j WHERE j.kind='sync.history'
   AND (j.state IN ('available','scheduled','running','retryable','pending')
        OR (j.state='completed' AND j.args->>'correlation_id'=$2::uuid::text
            AND j.finalized_at > now() - interval '24 hours'))
   AND j.args->>'organization_id'=$1::uuid::text AND j.args->>'scope_id'=$2::uuid::text
   AND j.args->>'schema_id'='ci_runs' AND j.args->>'native_id'=run.native_id)
 ORDER BY EXISTS (SELECT FROM normalize.mr_version m
   WHERE m.organization_id=v.organization_id AND m.area_id=v.area_id AND m.superseded_seq IS NULL
   AND m.source_branch=v.ref_name AND m.head_sha=v.sha) DESC,
 v.source_updated_at DESC NULLS LAST,run.native_id
 LIMIT $3`, org, scope, limit)
	if err != nil {
		return nil, fmt.Errorf("read unlinked GitHub runs: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (entity.SyncHistoryJob, error) {
		job := entity.SyncHistoryJob{OrganizationID: org, ScopeID: scope, SchemaID: "ci_runs", ObjectKind: "ci_run"}
		err := row.Scan(&job.ConnectionID, &job.NativeID)
		return job, err
	})
}
