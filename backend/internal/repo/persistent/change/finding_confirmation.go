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

const _findingConfirmationProjection = `SELECT id, finding_id, report_id, actor_user_id, idempotency_key, occurred_at, known_seq
    FROM change.finding_confirmation WHERE organization_id = $1 AND `

// LatestFindingConfirmation returns the audited confirmation of this report, if it exists.
func (r *Repo) LatestFindingConfirmation(ctx context.Context, org, finding, report entity.ID) (*entity.FindingConfirmation, error) {
	row := postgres.Conn(ctx, r.pool).QueryRow(ctx, _findingConfirmationProjection+`finding_id = $2 AND report_id = $3`,
		uuid.UUID(org), uuid.UUID(finding), uuid.UUID(report))
	return scanConfirmation(row)
}

// FindingConfirmationByKey looks up a completed idempotent confirmation attempt.
func (r *Repo) FindingConfirmationByKey(ctx context.Context, org, key entity.ID) (*entity.FindingConfirmation, error) {
	row := postgres.Conn(ctx, r.pool).QueryRow(ctx, _findingConfirmationProjection+`idempotency_key = $2`, uuid.UUID(org), uuid.UUID(key))
	return scanConfirmation(row)
}

func scanConfirmation(row pgx.Row) (*entity.FindingConfirmation, error) {
	var c entity.FindingConfirmation
	err := row.Scan(&c.ID, &c.FindingID, &c.ReportID, &c.ActorID, &c.Key, &c.At, &c.KnownSeq)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("change: read finding confirmation: %w", err)
	}
	return &c, nil
}

// InsertFindingConfirmation returns false when a confirmation already exists for the report or key.
func (r *Repo) InsertFindingConfirmation(ctx context.Context, org entity.ID, cmd entity.FindingConfirmation) (bool, error) {
	result, err := postgres.Conn(ctx, r.pool).Exec(ctx, `
        INSERT INTO change.finding_confirmation (organization_id, id, finding_id, report_id, actor_user_id, idempotency_key, occurred_at, known_seq)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
		uuid.UUID(org), uuid.UUID(cmd.ID), uuid.UUID(cmd.FindingID), uuid.UUID(cmd.ReportID), uuid.UUID(cmd.ActorID), uuid.UUID(cmd.Key), cmd.At, cmd.KnownSeq)
	if err != nil {
		return false, fmt.Errorf("change: insert finding confirmation: %w", err)
	}
	return result.RowsAffected() == 1, nil
}
