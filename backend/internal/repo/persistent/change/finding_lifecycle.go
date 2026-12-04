package change

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const _findingHistoryLimit = 200

// The current canonical observation selects the producer and profile. Verified state changes require
// reports from that stream on the repository's declared default branch, together with stable provenance.
// Include partial and ambiguous scans so that missing data cannot silently connect two snapshots.
const _findingHistory = `
WITH chosen AS (
    SELECT i.finding_id, f.rule_id, f.finding_kind, r.area_id, r.component_id, r.report_kind,
        r.language, r.profile_id, r.producer, r.report_format, r.mode, v.default_branch
    FROM unnest($2::uuid[], $3::uuid[]) AS i(finding_id, report_id)
    JOIN change.finding_identity f ON (f.organization_id, f.id) = ($1, i.finding_id)
    JOIN normalize.report r ON (r.organization_id, r.id, r.area_id) = (f.organization_id, i.report_id, f.area_id)
    JOIN normalize.repository_version v ON (v.organization_id, v.repository_id) = (r.organization_id, r.area_id)
        AND v.superseded_seq IS NULL AND NULLIF(v.default_branch, '') IS NOT NULL
    WHERE r.component_id IS NOT NULL
), streams AS (
    SELECT DISTINCT area_id, component_id, report_kind, language, profile_id, producer, report_format, mode, default_branch FROM chosen
), samples AS MATERIALIZED (
    SELECT stream.*, sample.id, sample.sha, sample.finished_at, sample.known_seq, sample.record_no, sample.provenance, sample.complete
    FROM streams stream
    CROSS JOIN LATERAL (
        SELECT r.id, r.sha, r.finished_at, r.known_seq, r.record_no,
            jsonb_build_array(r.producer_version, encode(r.rules_hash, 'hex'), encode(r.config_hash, 'hex'),
                encode(r.scope_hash, 'hex'), r.db_version)::text AS provenance,
            (r.completeness = 'complete' AND r.exit_class IN ('success','findings') AND COALESCE(r.skipped_count, 0) = 0
              AND NOT COALESCE(a.outcome = 'canceled', false) AND NULLIF(r.producer, '') IS NOT NULL
              AND r.rules_hash IS NOT NULL AND octet_length(r.rules_hash) > 0
              AND r.config_hash IS NOT NULL AND octet_length(r.config_hash) > 0
              AND r.scope_hash IS NOT NULL AND octet_length(r.scope_hash) > 0
              AND (r.report_kind NOT IN ('sca','image') OR NULLIF(r.db_version, '') IS NOT NULL)) AS complete
        FROM normalize.report r
        LEFT JOIN normalize.ci_attempt_version a ON (a.organization_id, a.attempt_id) = (r.organization_id, r.attempt_id)
            AND a.superseded_seq IS NULL
        WHERE r.organization_id = $1 AND r.area_id = stream.area_id AND r.component_id = stream.component_id
          AND (r.report_kind, r.report_format, r.mode) = (stream.report_kind, stream.report_format, stream.mode)
          AND (r.profile_id, r.producer, r.language) IS NOT DISTINCT FROM (stream.profile_id, stream.producer, stream.language)
          AND r.ref_name = stream.default_branch AND r.sha IS NOT NULL AND r.finished_at < $4
        ORDER BY r.finished_at DESC, r.known_seq DESC, r.record_no DESC, r.id DESC
        LIMIT $5
    ) sample
)
SELECT c.finding_id, s.id, s.finished_at, s.sha, s.provenance,
       COALESCE(facts.present, false), COALESCE(facts.moved, false), COALESCE(s.complete, false) AND NOT COALESCE(facts.uncertain, false)
FROM chosen c
JOIN samples s ON (s.area_id, s.component_id, s.report_kind, s.report_format, s.mode) = (c.area_id, c.component_id, c.report_kind, c.report_format, c.mode)
    AND (s.profile_id, s.producer, s.language) IS NOT DISTINCT FROM (c.profile_id, c.producer, c.language)
CROSS JOIN LATERAL (
    SELECT bool_or(c.finding_id = i.finding_identity_id AND i.match_kind <> 'uncertain') AS present,
        bool_or(c.finding_id = i.finding_identity_id AND i.match_kind = 'moved') AS moved,
        bool_or(i.match_kind IS NULL OR i.match_kind = 'uncertain') AS uncertain
    FROM normalize.finding_occurrence o
    LEFT JOIN change.occurrence_identity i ON (i.organization_id, i.occurrence_id) = (o.organization_id, o.id)
    WHERE (o.organization_id, o.report_id, o.finding_kind, o.rule_id) = ($1, s.id, c.finding_kind, c.rule_id)
) facts
ORDER BY c.finding_id, s.finished_at ASC, s.known_seq ASC, s.record_no ASC, s.id ASC`

// Decision transitions are recorded by a person. Pending drafts and automatic expiry do not count as decisions.
const _findingHumanDecisions = `
SELECT finding_id, decision_id, occurred_at, disposition, approved, effective_from, expires_at, withdrawn_at
FROM (
    SELECT v.finding_identity_id AS finding_id, v.decision_id, t.occurred_at, v.decision_type AS disposition,
        t.status = 'approved' AS approved, t.known_seq, t.id, v.effective_from, v.expires_at,
        (SELECT min(w.occurred_at) FROM decision.decision_transition w
         WHERE (w.organization_id, w.decision_version_id) = (t.organization_id, t.decision_version_id)
           AND w.status = 'withdrawn' AND w.occurred_at >= t.occurred_at) AS withdrawn_at
    FROM decision.decision_version v
    JOIN decision.decision_transition t ON (t.organization_id, t.decision_version_id) = (v.organization_id, v.id)
    JOIN change.finding_identity f ON (f.organization_id, f.id, f.area_id, f.finding_kind) = (v.organization_id, v.finding_identity_id, v.area_id, v.finding_kind)
    WHERE v.organization_id = $1 AND v.finding_identity_id = ANY($2::uuid[]) AND t.occurred_at < $3
      AND v.decision_type IN ('false_positive', 'accepted_risk', 'not_applicable') AND t.status IN ('approved', 'rejected')
    UNION ALL
    SELECT c.finding_id, c.id, c.occurred_at, 'confirmed', true, c.known_seq, c.id, NULL::timestamptz, CAST(NULL AS timestamptz), NULL
    FROM change.finding_confirmation c
    WHERE c.organization_id = $1 AND c.finding_id = ANY($2::uuid[]) AND c.occurred_at < $3
) audited
ORDER BY occurred_at, known_seq, id`

// FindingHistory reads comparable source and decision evidence for previously authorized findings.
func (r *Repo) FindingHistory(ctx context.Context, org entity.ID, visible []entity.FindingDetail, to time.Time) (map[entity.ID]entity.FindingHistory, error) {
	ids, reports := make([]uuid.UUID, 0, len(visible)), make([]uuid.UUID, 0, len(visible))
	for i := range visible {
		f := &visible[i]
		ids, reports = append(ids, uuid.UUID(f.ID)), append(reports, uuid.UUID(f.Report.ID))
	}
	conn := postgres.Conn(ctx, r.pool)
	rows, err := conn.Query(ctx, _findingHistory, uuid.UUID(org), ids, reports, to, _findingHistoryLimit+1)
	if err != nil {
		return nil, fmt.Errorf("change: read finding history: %w", err)
	}
	out := make(map[entity.ID]entity.FindingHistory, len(visible))
	var id entity.ID
	var sample entity.FindingHistorySample
	_, err = pgx.ForEachRow(rows, []any{&id, &sample.ReportID, &sample.At, &sample.SHA, &sample.Provenance, &sample.Present, &sample.Moved, &sample.Observable}, func() error {
		h := out[id]
		h.Samples = append(h.Samples, sample)
		out[id] = h
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("change: read finding history rows: %w", err)
	}
	for id, h := range out {
		if len(h.Samples) > _findingHistoryLimit {
			h.Samples, h.Limited = h.Samples[1:], true
			out[id] = h
		}
	}
	rows, err = conn.Query(ctx, _findingHumanDecisions, uuid.UUID(org), ids, to)
	if err != nil {
		return nil, fmt.Errorf("change: read finding decisions: %w", err)
	}
	var decision entity.FindingHumanDecision
	_, err = pgx.ForEachRow(rows, []any{&id, &decision.DecisionID, &decision.At, &decision.Kind, &decision.Approved, &decision.EffectiveFrom, &decision.ExpiresAt, &decision.WithdrawnAt}, func() error {
		h := out[id]
		h.Decisions = append(h.Decisions, decision)
		out[id] = h
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("change: read finding decision rows: %w", err)
	}
	return out, nil
}
