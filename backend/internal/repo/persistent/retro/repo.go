// Package retro stores the experiment plan and its final decision under tenant isolation.
package retro

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

type Repo struct{ pool *pgxpool.Pool }

func New(pool *pgxpool.Pool) *Repo { return &Repo{pool: pool} }

type resolution struct {
	Decision   *entity.RetroDecision
	Comparison *entity.RetroComparison
	Restricted []entity.ID
}

func (r *Repo) ByKey(ctx context.Context, org, key entity.ID) (entity.RetroExperiment, error) {
	return scan(postgres.Conn(ctx, r.pool).QueryRow(ctx, `
SELECT experiment, resolution FROM decision.retro_experiment
WHERE organization_id = $1 AND confirmation_id = $2`, uuid.UUID(org), uuid.UUID(key)))
}

func (r *Repo) Get(ctx context.Context, org, project, id entity.ID) (entity.RetroExperiment, error) {
	return scan(postgres.Conn(ctx, r.pool).QueryRow(ctx, `
SELECT experiment, resolution FROM decision.retro_experiment
WHERE organization_id = $1 AND project_id = $2 AND id = $3`, uuid.UUID(org), uuid.UUID(project), uuid.UUID(id)))
}

func (r *Repo) List(ctx context.Context, org, project, after entity.ID, limit int) ([]entity.RetroExperiment, error) {
	var cursor *uuid.UUID
	if !after.IsZero() {
		cursor = new(uuid.UUID(after))
	}
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `
SELECT experiment, resolution FROM decision.retro_experiment
WHERE organization_id = $1 AND project_id = $2 AND ($3::uuid IS NULL OR id < $3)
ORDER BY id DESC LIMIT $4`, uuid.UUID(org), uuid.UUID(project), cursor, limit)
	if err != nil {
		return nil, fmt.Errorf("list retro experiments: %w", err)
	}
	defer rows.Close()
	var out []entity.RetroExperiment
	for rows.Next() {
		e, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (r *Repo) Insert(ctx context.Context, org, key entity.ID, e *entity.RetroExperiment) (bool, error) {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `
INSERT INTO decision.retro_experiment (organization_id, project_id, id, confirmation_id, experiment)
VALUES ($1, $2, $3, $4, $5) ON CONFLICT (organization_id, confirmation_id) DO NOTHING`, uuid.UUID(org), uuid.UUID(e.ProjectID), uuid.UUID(e.ID), uuid.UUID(key), e)
	if err != nil {
		return false, fmt.Errorf("insert retro experiment: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (r *Repo) Resolve(ctx context.Context, org entity.ID, e *entity.RetroExperiment) (bool, error) {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `
UPDATE decision.retro_experiment SET resolution = $1
WHERE organization_id = $2 AND project_id = $3 AND id = $4 AND resolution IS NULL`,
		resolution{Decision: e.Decision, Comparison: e.Comparison, Restricted: e.Restricted}, uuid.UUID(org), uuid.UUID(e.ProjectID), uuid.UUID(e.ID))
	if err != nil {
		return false, fmt.Errorf("resolve retro experiment: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func scan(row pgx.Row) (entity.RetroExperiment, error) {
	var e entity.RetroExperiment
	var final *resolution
	if err := row.Scan(&e, &final); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return e, entity.ErrNotFound
		}
		return e, fmt.Errorf("read retro experiment: %w", err)
	}
	if final != nil {
		e.Decision, e.Comparison, e.Restricted = final.Decision, final.Comparison, final.Restricted
	}
	return e, nil
}
