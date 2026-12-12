package queue

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

var errNoTx = errors.New("queue: job must be enqueued inside a data transaction")

type Queue struct {
	client *river.Client[pgx.Tx]
}

func New(client *river.Client[pgx.Tx]) *Queue {
	return &Queue{client: client}
}

func (q *Queue) Enqueue(ctx context.Context, job entity.Job, queue string) error {
	return q.insert(ctx, job, &river.InsertOpts{Queue: queue})
}

func (q *Queue) EnqueueAt(ctx context.Context, job entity.Job, queue string, at time.Time) error {
	return q.insert(ctx, job, &river.InsertOpts{Queue: queue, ScheduledAt: at})
}

var _activeStates = []rivertype.JobState{
	rivertype.JobStateAvailable, rivertype.JobStatePending, rivertype.JobStateRunning,
	rivertype.JobStateRetryable, rivertype.JobStateScheduled,
}

func (q *Queue) insert(ctx context.Context, job entity.Job, opts *river.InsertOpts) error {
	tx, ok := postgres.TxFrom(ctx)
	if !ok {
		return errNoTx
	}
	// Both publication producers hold the summary lock. Adopt any active
	// legacy job without a River key until it finishes and releases the slot.
	if publish, ok := job.(entity.OutboundPublishJob); ok {
		var legacy bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM public.river_job WHERE kind = 'outbound.publish' AND unique_key IS NULL
			AND state IN ('available','pending','running','retryable','scheduled')
			AND args @> jsonb_build_object('organization_id', $1::text, 'mr_id', $2::text)
		)`, publish.OrganizationID.String(), publish.MRID.String()).Scan(&legacy)
		if err != nil {
			return fmt.Errorf("queue: check legacy publication job: %w", err)
		}
		if legacy {
			return nil
		}
	}
	// CI history can span thousands of one-run pages. Reserve a worker so a
	// continuation can advance while bulk workers reconcile other sources.
	if page, ok := job.(entity.SyncPageJob); ok && page.DataKind == "ci" && opts.Queue == entity.QueueBulk {
		opts.Queue = entity.QueueCIImport
	}
	if _, unique := job.(entity.ActiveUnique); unique {
		opts.UniqueOpts = river.UniqueOpts{ByArgs: true, ByState: _activeStates}
	}
	if _, err := q.client.InsertTx(ctx, tx, job, opts); err != nil {
		return fmt.Errorf("queue: insert %s: %w", job.Kind(), err)
	}
	return nil
}

// EnqueueNearest inserts a unique scheduled job, advancing an existing timer when needed.
func (q *Queue) EnqueueNearest(ctx context.Context, job entity.Job, queue string, at time.Time) error {
	tx, ok := postgres.TxFrom(ctx)
	if !ok {
		return errNoTx
	}
	result, err := q.client.InsertTx(ctx, tx, job, &river.InsertOpts{
		Queue: queue, ScheduledAt: at, UniqueOpts: river.UniqueOpts{ByArgs: true, ByState: _activeStates},
	})
	if err != nil {
		return fmt.Errorf("queue: schedule %s: %w", job.Kind(), err)
	}
	if result.UniqueSkippedAsDuplicate {
		_, err := tx.Exec(ctx, `UPDATE public.river_job SET scheduled_at = $2
			WHERE id = $1 AND state = 'scheduled' AND scheduled_at > $2`, result.Job.ID, at)
		if err != nil {
			return fmt.Errorf("queue: advance %s: %w", job.Kind(), err)
		}
	}
	return nil
}
