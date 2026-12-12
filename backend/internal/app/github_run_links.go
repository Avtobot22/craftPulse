package app

import (
	"context"
	"errors"
	"time"

	"github.com/Avtobot22/craftPulse/backend/config"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	syncrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/sync"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/queue"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// RecoverGitHubRunLinks uses the regular history queue, including source
// leases, retry handling, normalized evidence and invalidation of metrics.
func RecoverGitHubRunLinks(ctx context.Context, cfg config.Config, org, scope entity.ID, limit int, apply bool) (int, error) {
	if org.IsZero() || scope.IsZero() || limit < 1 || limit > 1000 {
		return 0, errors.New("required: organization, scope and limit between 1 and 1000")
	}
	pool, err := postgres.New(ctx, cfg.DB.URL, cfg.DB.Password.Value(), _workerSession...)
	if err != nil {
		return 0, err
	}
	defer pool.Close()
	jobs, err := riverInsertClient(pool)
	if err != nil {
		return 0, err
	}
	q := queue.New(jobs)
	var count int
	err = persistent.NewTransactor(pool).InOrgTx(ctx, org, func(ctx context.Context) error {
		candidates, err := syncrepo.NewRepo(pool).GitHubRunCandidates(ctx, org, scope, limit)
		if err != nil {
			return err
		}
		count = len(candidates)
		if !apply || count == 0 {
			return nil
		}
		start := time.Now().UTC()
		for i := range candidates {
			job := &candidates[i]
			// Use a stable repair key per scope so identical active jobs coalesce.
			job.CorrelationID = scope
			if err := q.EnqueueAt(ctx, *job, entity.QueueBulk, start.Add(time.Duration(i)*6*time.Second)); err != nil {
				return err
			}
		}
		return nil
	})
	return count, err
}
