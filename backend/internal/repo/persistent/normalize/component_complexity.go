package normalize

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) ComponentComplexity(ctx context.Context, org entity.ID, targets []entity.ComponentComplexityTarget) ([]entity.ComponentComplexity, error) {
	components, areas := make([]uuid.UUID, len(targets)), make([]uuid.UUID, len(targets))
	languages, profiles := make([]string, len(targets)), make([]string, len(targets))
	for i, target := range targets {
		components[i], areas[i] = uuid.UUID(target.ComponentID), uuid.UUID(target.AreaID)
		languages[i], profiles[i] = target.Language, target.ProfileID
	}
	// Select one area-readable report per confirmed stream. Restricted executions need object-level access
	// and are excluded from this area-level chart. An incomplete rerun cannot replace a full measurement.
	// Extract the threshold before expanding functions to avoid decompressing the report per function.
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
		SELECT t.component_id, t.language, t.profile_id, COALESCE(NULLIF(repo.name,''),repo.path,''),
		       COALESCE(repo.default_branch,''), COALESCE(observed.sha,''), observed.run_id, observed.complete,
		       observed.threshold, totals.measured, totals.above
		FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[])
		     WITH ORDINALITY AS t(component_id, area_id, language, profile_id, position)
		LEFT JOIN normalize.repository_version repo ON repo.organization_id = $1 AND repo.repository_id = t.area_id
		  AND repo.superseded_seq IS NULL
		LEFT JOIN LATERAL (
		    SELECT r.sha, CASE WHEN run.current_area_id = t.area_id AND run.deleted_at IS NULL THEN run.id END AS run_id, f.facts,
		           (f.facts #>> '{thresholds,ccn_threshold}')::int AS threshold,
		           (r.completeness = 'complete' AND r.exit_class IN ('success','findings')
		            AND NOT COALESCE(a.outcome = 'canceled',false)) AS complete
		    FROM normalize.report r
		    JOIN normalize.code_report_fact f ON (f.organization_id, f.report_id) = (r.organization_id, r.id)
		    LEFT JOIN normalize.ci_attempt_version a ON (a.organization_id,a.attempt_id) = (r.organization_id,r.attempt_id)
		      AND a.superseded_seq IS NULL
		    LEFT JOIN normalize.source_object run ON (run.organization_id,run.id) = (r.organization_id,COALESCE(r.run_id,a.run_id))
		    LEFT JOIN normalize.source_object attempt ON (attempt.organization_id,attempt.id) = (r.organization_id,r.attempt_id)
		    WHERE r.organization_id = $1 AND r.area_id = t.area_id AND r.component_id = t.component_id
		      AND r.ref_name = repo.default_branch AND r.report_kind = 'code' AND r.language = t.language
		      AND r.profile_id = t.profile_id AND r.report_format = 'lizard_csv' AND r.producer = 'lizard'
		      AND r.mode = 'builtin' AND r.sha IS NOT NULL AND t.profile_id <> ''
		      AND NOT COALESCE(run.restricted,false) AND NOT COALESCE(attempt.restricted,false)
		    ORDER BY complete DESC, COALESCE(r.finished_at,r.started_at) DESC NULLS LAST,
		             r.known_seq DESC, r.record_no DESC, r.id DESC
		    LIMIT 1
		) observed ON true
		LEFT JOIN LATERAL (
		    SELECT count(*)::int AS measured,
		           count(*) FILTER (WHERE (fn->>'ccn')::int > observed.threshold)::int AS above
		    FROM jsonb_array_elements(COALESCE(observed.facts->'functions','[]'::jsonb)) fn
		) totals ON observed.complete
		ORDER BY t.position`, uuid.UUID(org), components, areas, languages, profiles)
	if err != nil {
		return nil, fmt.Errorf("normalize: read component complexity: %w", err)
	}
	return pgx.CollectRows(rows, scanComponentComplexity)
}

func scanComponentComplexity(row pgx.CollectableRow) (entity.ComponentComplexity, error) {
	var result entity.ComponentComplexity
	var id uuid.UUID
	var run *uuid.UUID
	var profile string
	var complete *bool
	var threshold, measured, above *int
	err := row.Scan(&id, &result.Language, &profile, &result.RepositoryName, &result.Branch, &result.SHA, &run,
		&complete, &threshold, &measured, &above)
	if err != nil {
		return result, fmt.Errorf("normalize: scan component complexity: %w", err)
	}
	result.ComponentID = entity.ID(id)
	if run != nil {
		result.RunID = new(entity.ID(*run))
	}
	switch {
	case profile == "":
		result.State = entity.ComplexityProfileMissing
	case result.Branch == "":
		result.State = entity.ComplexityBranchMissing
	case complete == nil:
		result.State = entity.ComplexityReportMissing
	case !*complete:
		result.State = entity.ComplexityIncomplete
	case measured == nil || *measured == 0:
		result.State = entity.ComplexityNoFunctions
	case threshold == nil:
		result.State, result.Measured = entity.ComplexityThreshold, measured
	default:
		result.State, result.Measured, result.Above, result.Threshold = entity.ComplexityMeasured, measured, above, threshold
	}
	return result, nil
}
