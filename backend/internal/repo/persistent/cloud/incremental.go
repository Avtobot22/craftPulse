package cloud

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// Reuse links only to original successful runs. Never chain cached results,
// cross repository boundaries or renew their lifetime by reading them.
func (r *Repo) Reuse(ctx context.Context, j Job, inputs map[string]string) (map[string]string, error) {
	found := map[string]string{}
	if j.Reason == "manual" || len(inputs) == 0 {
		return found, nil
	}
	err := r.org(ctx, j.Org, func(ctx context.Context, db postgres.DBTX) error {
		rows, err := db.Query(ctx, `WITH recent AS (
 SELECT id,scanned,receipts,finished_at FROM change.cloud_run
 WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3 AND status='completed'
 AND (NOT $6::boolean OR (reason IN ('default','manual') AND ref_name=$7))
 AND scanned <> '{}'::jsonb AND finished_at > now()-interval '7 days'
 ORDER BY finished_at DESC LIMIT 100
 )
 SELECT DISTINCT ON (part.key) part.key,r.id::text FROM recent r
 CROSS JOIN LATERAL jsonb_each_text(r.scanned) part
 WHERE ($4::jsonb ->> part.key)=part.value AND cardinality(r.receipts)>0
 AND NOT EXISTS (SELECT FROM unnest(r.receipts) AS x(id)
 WHERE NOT EXISTS (SELECT FROM normalize.analysis_run a JOIN ingest.receipt rc ON (rc.organization_id,rc.id)=(a.organization_id,a.receipt_id)
 WHERE a.organization_id=$1 AND a.receipt_id=x.id AND rc.project_id=$2 AND rc.scope_id=$3 AND rc.status='accepted'))
 AND NOT EXISTS (SELECT FROM normalize.rejected_report p WHERE p.organization_id=$1 AND p.receipt_id=ANY(r.receipts)
 AND p.component_id=part.key::uuid)
 AND EXISTS (SELECT FROM normalize.report p WHERE p.organization_id=$1 AND p.receipt_id=ANY(r.receipts)
 AND p.component_id=part.key::uuid AND p.area_id=$5 AND p.completeness='complete')
 -- A PR report cannot establish a baseline. Even an earlier default run
 -- is reusable only while its reports still cover the current matrix.
 AND (NOT $6::boolean OR NOT EXISTS (
   SELECT FROM change.profile_entry e
   WHERE e.organization_id=$1 AND e.component_id=part.key::uuid AND e.mode='builtin'
   AND e.profile_version_id=(SELECT id FROM change.profile_version
     WHERE organization_id=$1 AND project_id=$2 ORDER BY version_no DESC LIMIT 1)
   AND NOT EXISTS (
     SELECT FROM change.baseline b
     JOIN normalize.report p ON (p.organization_id,p.id)=(b.organization_id,b.report_id)
     WHERE b.organization_id=$1 AND b.component_id=e.component_id AND b.language=e.language
     AND b.analysis_kind=e.analysis_kind AND b.superseded_at IS NULL
     AND p.receipt_id=ANY(r.receipts) AND p.area_id=$5 AND p.ref_name=$7
   )
 ))
 ORDER BY part.key,r.finished_at DESC,r.id`, uuid.UUID(j.Org), uuid.UUID(j.Project), uuid.UUID(j.Scope),
			inputs, uuid.UUID(j.Area), j.Reason == "default", j.Ref)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var component, source string
			if err := rows.Scan(&component, &source); err != nil {
				return err
			}
			found[component] = source
		}
		return rows.Err()
	})
	return found, err
}

// A fully reused revision produces no new ingest events. Refresh affected
// reviews in the same transaction that makes the mapping visible.
func refreshReviews(ctx context.Context, db postgres.DBTX, j Job) error {
	rows, err := db.Query(ctx, `SELECT DISTINCT mr_id FROM normalize.mr_version
 WHERE organization_id=$1 AND area_id=$2 AND superseded_seq IS NULL
 AND $3 IN (head_sha,base_sha,merge_base_sha)`, uuid.UUID(j.Org), uuid.UUID(j.Area), j.SHA)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return err
	}
	for _, id := range ids {
		if err := j.Refresh(ctx, entity.ID(id)); err != nil {
			return err
		}
	}
	return nil
}
