package normalize

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// A complete export must account for the exact normalized events in its interval.
// Replay rows point to the original accepted facts, including those received in earlier JSON batches.
// First materialize the small receipt scope, then compare the two multisets in one pass per candidate.
const _taskImportHistory = `
WITH archives AS MATERIALIZED (
  SELECT r.id, r.record_count,
         (r.manifest->'period'->>'from')::timestamptz AS starts,
         (r.manifest->'period'->>'to')::timestamptz AS ends
    FROM normalize.source_object area
    JOIN ingest.receipt r ON r.organization_id = area.organization_id
         AND r.source_instance_id = area.instance_id AND r.project_id::text = area.native_id
   WHERE area.organization_id = $1 AND area.id = $2 AND area.object_kind = 'tracker_project'
     AND r.channel = 'import' AND r.schema_id = 'task_events' AND r.status = 'accepted'
     AND r.rejected_count = 0 AND r.received_at <= $4 AND r.manifest->'source'->>'provider' = 'universal'
     AND r.manifest->'area'->>'native_id' = area.native_id AND r.manifest->>'completeness' = 'complete'
     AND r.manifest->'selection'->'end' = 'true'::jsonb AND r.manifest->'selection'->'truncated' = '[]'::jsonb
     AND r.manifest->'selection'->>'cursor' IS NULL AND r.manifest->'selection'->>'next_cursor' IS NULL
     AND (r.manifest->'selection'->>'total_count')::bigint = r.record_count
), verified AS (
  SELECT a.starts, a.ends FROM archives a
   CROSS JOIN LATERAL (
     SELECT COALESCE(sum(ledger_count), 0) AS record_count,
            count(*) FILTER (WHERE ledger_count <> event_count OR invalid) AS mismatches
       FROM (
         SELECT count(*) FILTER (WHERE ledger) AS ledger_count,
                count(*) FILTER (WHERE NOT ledger) AS event_count,
                bool_or(invalid) AS invalid
           FROM (
             SELECT coalesce(i.first_receipt_id, i.receipt_id) AS receipt_id,
                    coalesce(i.first_record_no, i.record_no) AS record_no, true AS ledger,
                    i.record_kind <> 'task_event' OR i.outcome NOT IN ('accepted', 'replay') AS invalid
               FROM ingest.record i WHERE i.organization_id = $1 AND i.receipt_id = a.id
             UNION ALL
             SELECT e.receipt_id, e.record_no, false, false
               FROM normalize.task_event e
              WHERE e.organization_id = $1 AND e.area_id = $2 AND e.known_seq <= $3
                AND (e.superseded_seq IS NULL OR e.superseded_seq > $3)
                AND e.event_time >= a.starts AND e.event_time < a.ends
           ) facts
          GROUP BY receipt_id, record_no
       ) keys
   ) comparison
   WHERE a.starts < a.ends AND a.ends <= $4
     AND comparison.record_count = a.record_count AND comparison.mismatches = 0
), coverage AS (
  SELECT unnest(range_agg(tstzrange(starts, ends, '[)'))) AS span FROM verified
)
SELECT lower(span), upper(span) FROM coverage ORDER BY upper(span) DESC LIMIT 1`

func (r *Repo) TaskImportHistory(ctx context.Context, org, area entity.ID, seq int64, asOf time.Time) (*entity.Period, error) {
	var from, to time.Time
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, _taskImportHistory, uuid.UUID(org), uuid.UUID(area), seq, asOf).Scan(&from, &to)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("normalize: task export coverage: %w", err)
	}
	return &entity.Period{From: &from, To: &to}, nil
}
