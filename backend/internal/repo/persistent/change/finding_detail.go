package change

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) ReadFindingSnapshot(ctx context.Context, org entity.ID, read func(context.Context) error) error {
	return postgres.InOrgSnapshot(ctx, r.pool, uuid.UUID(org), read)
}

func (r *Repo) GitLabFindingSource(ctx context.Context, org, area, report entity.ID) (entity.GitLabFindingSource, error) {
	var source entity.GitLabFindingSource
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `
		SELECT COALESCE(NULLIF(src.base_url, ''), src.instance_key), COALESCE(repo.web_url, ''),
		       COALESCE(NULLIF(repo.path, ''), CASE WHEN rec.manifest #>> '{area,native_id}' = area.native_id
		           THEN rec.manifest #>> '{area,key}' END, '')
		FROM normalize.report r
		JOIN normalize.source_object area ON (area.organization_id, area.id) = (r.organization_id, r.area_id)
		    AND area.object_kind = 'repository' AND area.deleted_at IS NULL
		JOIN connect.source_instance src ON (src.organization_id, src.id) = (area.organization_id, area.instance_id)
		    AND src.provider = 'gitlab'
		LEFT JOIN normalize.repository_version repo ON (repo.organization_id, repo.repository_id) = (area.organization_id, area.id)
		    AND repo.superseded_seq IS NULL
		LEFT JOIN ingest.receipt rec ON (rec.organization_id, rec.id) = (r.organization_id, r.receipt_id)
		    AND rec.source_instance_id = area.instance_id
		WHERE (r.organization_id, r.area_id, r.id) = ($1, $2, $3)`,
		uuid.UUID(org), uuid.UUID(area), uuid.UUID(report)).Scan(&source.InstanceURL, &source.RepositoryURL, &source.ProjectPath)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return source, fmt.Errorf("change: read GitLab finding source: %w", err)
	}
	return source, nil
}

// SonarFindingProject resolves the instance and project of the specific normalized analysis.
func (r *Repo) SonarFindingProject(ctx context.Context, org, area, report entity.ID) (base, project string, err error) {
	err = postgres.Conn(ctx, r.pool).QueryRow(ctx, `
  SELECT COALESCE(NULLIF(src.base_url,''),src.instance_key), a.native_id
  FROM normalize.report r
  JOIN normalize.source_object a ON (a.organization_id,a.id)=(r.organization_id,r.area_id)
  JOIN connect.source_instance src ON (src.organization_id,src.id)=(a.organization_id,a.instance_id)
  WHERE (r.organization_id,r.area_id,r.id)=($1,$2,$3)
    AND r.report_kind='sonar' AND r.sonar_analysis_id IS NOT NULL
    AND a.object_kind='analysis_project' AND a.deleted_at IS NULL AND src.provider='sonarqube'`,
		uuid.UUID(org), uuid.UUID(area), uuid.UUID(report)).Scan(&base, &project)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("change: read SonarQube finding project: %w", err)
	}
	return base, project, nil
}

// FindingObservations prefers a complete observation within the requested component scope.
func (r *Repo) FindingObservations(ctx context.Context, org, id entity.ID, sel entity.FindingSelection) ([]entity.FindingDetail, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
		SELECT f.id, f.area_id, f.finding_kind, f.first_seen_at, o.*
		FROM change.finding_identity f
		CROSS JOIN LATERAL (
			SELECT o.rule_id, COALESCE(o.native_id, ''), COALESCE(o.path, ''), o.line_start, o.line_end,
			       COALESCE(o.package_purl, ''), COALESCE(o.native_severity, ''), COALESCE(o.native_confidence, ''),
			       COALESCE(o.mapped_severity, ''), COALESCE(o.severity_mapping_version, 0),
			       CASE WHEN f.finding_kind = 'secret' THEN
			           jsonb_build_object('external_suppressions', o.evidence->'external_suppressions')
			        ELSE o.evidence END,
			       r.id, r.component_id, r.report_kind, COALESCE(r.sha, ''), COALESCE(r.profile_id, ''),
			       COALESCE(r.producer, ''), COALESCE(r.producer_version, ''), r.mode, r.rules_hash,
			       COALESCE(r.db_version, ''), r.completeness, COALESCE(r.run_id, a.run_id)
			FROM change.occurrence_identity i
			JOIN normalize.finding_occurrence o ON (o.organization_id, o.id) = (i.organization_id, i.occurrence_id)
			JOIN normalize.report r ON (r.organization_id, r.id, r.area_id) = (o.organization_id, o.report_id, f.area_id)
			LEFT JOIN normalize.ci_attempt_version a ON a.organization_id = r.organization_id
			    AND a.attempt_id = r.attempt_id AND a.superseded_seq IS NULL
			WHERE i.organization_id = f.organization_id AND i.finding_identity_id = f.id AND o.finding_kind = f.finding_kind
			  AND (NOT $7::boolean OR r.component_id = ANY($6::uuid[]))
			ORDER BY (r.completeness = 'complete' AND r.exit_class IN ('success', 'findings')
			          AND NOT COALESCE(a.outcome = 'canceled', false)) DESC,
			         COALESCE(r.finished_at, r.started_at, i.reported_at) DESC,
			         r.known_seq DESC, r.record_no DESC, r.id DESC, o.id
			LIMIT 1
		) o
		WHERE f.organization_id = $1 AND (NULLIF($2::uuid, '00000000-0000-0000-0000-000000000000') IS NULL OR f.id = $2)
		  AND f.area_id = ANY($3::uuid[])
		  AND (f.finding_kind IN ('code', 'docs', 'openapi') OR f.area_id = ANY($4::uuid[]))
		  AND ($5 = '' OR f.finding_kind = $5)`,
		uuid.UUID(org), uuid.UUID(id), sel.Areas, sel.SecurityAreas, sel.Kind, sel.Components, len(sel.Components) > 0)
	if err != nil {
		return nil, fmt.Errorf("change: read finding observations: %w", err)
	}
	out, err := pgx.CollectRows(rows, scanFinding)
	if err != nil {
		return nil, fmt.Errorf("change: scan finding observations: %w", err)
	}
	return out, nil
}

func scanFinding(row pgx.CollectableRow) (entity.FindingDetail, error) {
	var out entity.FindingDetail
	o, report := &out.Observation, &out.Report
	err := row.Scan(&out.ID, &out.AreaID, &out.Kind, &out.FirstSeenAt,
		&o.RuleID, &o.NativeID, &o.Path, &o.LineStart, &o.LineEnd, &o.PackagePURL, &o.NativeSeverity, &o.NativeConfidence,
		&o.MappedSeverity, &o.SeverityMappingVersion, &o.Evidence, &report.ID, &out.ComponentID, &out.ReportKind, &report.SHA, &report.ProfileID,
		&report.Producer, &report.ProducerVersion, &report.Mode, &report.RulesHash, &report.DBVersion, &report.Completeness, &out.ReportRunID)
	return out, err
}
