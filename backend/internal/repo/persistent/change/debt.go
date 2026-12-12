package change

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// TaskDebt reads public code findings for an already authorized set of MRs.
// Do not fill gaps with older results, partially compared services or evidence
// from a separately authorized CI or analysis source.
func (r *Repo) TaskDebt(ctx context.Context, org, project entity.ID, mrs []entity.ID, seq int64, at time.Time) ([]entity.TaskDebtPoint, error) {
	ids := make([]uuid.UUID, len(mrs))
	for i := range mrs {
		ids[i] = uuid.UUID(mrs[i])
	}
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
 SELECT s.mr_id,s.head_sha,counts.added,counts.fixed
 FROM unnest($3::uuid[]) m(id)
 CROSS JOIN LATERAL (
 SELECT * FROM change.summary_revision WHERE organization_id=$1 AND mr_id=m.id
 AND knowledge_seq<=$4 AND built_at<=$5 ORDER BY revision_no DESC LIMIT 1
 ) s
 JOIN change.profile_version p ON (p.organization_id,p.id)=(s.organization_id,s.profile_version_id) AND p.project_id=$2
 JOIN change.summary_input c ON (c.organization_id,c.summary_revision_id)=(s.organization_id,s.id) AND c.input_kind='calc_revision'
 CROSS JOIN LATERAL (
 SELECT count(DISTINCT i.finding_identity_id) FILTER (WHERE i.item_kind='new') AS added,
 count(DISTINCT i.finding_identity_id) FILTER (WHERE i.item_kind='resolved') AS fixed
 FROM change.summary_item i
 WHERE i.organization_id=$1 AND i.summary_revision_id=s.id AND i.required_right='none' AND i.analysis_kind='code'
 AND i.component_id IS NOT NULL AND i.item_kind IN ('new','resolved')
 ) counts
 WHERE s.status IN ('ready','superseded') AND s.base_sha IS NOT NULL AND s.ci_source_area_id IS NULL
 AND (SELECT bool_and(stream @> '{"complete":true,"comparable":true}'::jsonb)
 FROM jsonb_array_elements(nullif(c.calculation->'technical'->'streams','null'::jsonb)) stream WHERE stream->>'Kind'='code')
 AND NOT EXISTS(SELECT FROM change.summary_input i JOIN normalize.report r
 ON (r.organization_id,r.id)=(i.organization_id,i.input_id)
 WHERE i.organization_id=$1 AND i.summary_revision_id=s.id AND i.input_kind='report' AND r.repository_id IS NOT NULL)`,
		uuid.UUID(org), uuid.UUID(project), ids, seq, at)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (entity.TaskDebtPoint, error) {
		var p entity.TaskDebtPoint
		err := row.Scan((*uuid.UUID)(&p.MRID), &p.HeadSHA, &p.Introduced, &p.Resolved)
		return p, err
	})
}
