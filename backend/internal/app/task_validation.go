package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/Avtobot22/craftPulse/backend/config"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	calcrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/calc"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/queue"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/calc"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// PublishTaskValidation queues a one-off calculation and waits for its published revision.
func PublishTaskValidation(ctx context.Context, cfg config.Config, org, team entity.ID, w entity.Window, asOf time.Time) (entity.ID, error) {
	pool, err := postgres.New(ctx, cfg.DB.URL, cfg.DB.Password.Value(), _workerSession...)
	if err != nil {
		return entity.ID{}, fmt.Errorf("task validation: %w", err)
	}
	defer pool.Close()
	jobs, err := riverInsertClient(pool)
	if err != nil {
		return entity.ID{}, err
	}
	u := calc.New(calc.Deps{Repo: calcrepo.NewRepo(pool), Tx: persistent.NewTransactor(pool), Queue: queue.New(jobs), NewID: newID})
	series, err := u.RequestTaskValidation(ctx, org, team, w, asOf)
	if err != nil {
		return entity.ID{}, err
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		rev, err := u.Revision(ctx, org, series, nil)
		if err == nil {
			return rev.ID, nil
		}
		if !errors.Is(err, entity.ErrNotFound) {
			return entity.ID{}, err
		}
		select {
		case <-ctx.Done():
			return entity.ID{}, fmt.Errorf("wait for validation series %s: %w", series, ctx.Err())
		case <-ticker.C:
		}
	}
}
