// TEMP github-repair: remove this file after synchronization.
package app

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	syncrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/sync"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/sync"
)

// Pin the one-off pass to the audited tenant, connection and repository.
// Sleep after each call, including slow ones, rather than accumulating ticks.
func runGitHubRepair(ctx context.Context, pool *pgxpool.Pool, collection *sync.UseCase, log zerolog.Logger) error {
	target := entity.GitHubRepair{
		Org:        entity.ID(uuid.MustParse("01a268b5-5b9f-7560-9e05-f949b04f9ebb")),
		Connection: entity.ID(uuid.MustParse("01a268b5-8102-71da-b8bb-5e109ad65377")),
		Scope:      entity.ID(uuid.MustParse("01a268b5-817a-7e23-bddc-27210089a567")),
	}
	store := syncrepo.NewRepo(pool)
	ctx = log.WithContext(ctx)
	for ctx.Err() == nil {
		target.Claim = entity.ID(uuid.New())
		step, cancel := context.WithTimeout(ctx, 90*time.Second)
		done, err := collection.RepairGitHub(step, store, target)
		cancel()
		delay := 6 * time.Second
		if err != nil && ctx.Err() == nil {
			log.Warn().Err(err).Msg("github repair checkpoint retained")
			delay = time.Minute
		} else if done {
			return nil
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay):
		}
	}
	return nil
}
