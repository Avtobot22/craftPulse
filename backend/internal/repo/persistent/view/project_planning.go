package view

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const _readPlanningItem = `SELECT p.id, p.created_at, p.input_hash, p.input, p.comparison, p.owner_id,
  COALESCE(NULLIF(u.display_name, ''), p.owner_id::text, ''), p.deadline, COALESCE(p.chosen_option, ''), p.decided_at
FROM view.project_planning p LEFT JOIN org.app_user u ON (u.organization_id, u.id) = (p.organization_id, p.owner_id)
WHERE p.organization_id=$1 AND p.project_id=$2`

func (r *Repo) PlanningItems(ctx context.Context, org, project entity.ID, decisions bool, sprint *entity.ID) ([]entity.PlanningItem, error) {
	var sprintID string
	if sprint != nil {
		sprintID = sprint.String()
	}
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, _readPlanningItem+`
  AND (NOT $3 OR p.owner_id IS NOT NULL)
  AND ($4 = '' OR p.input->>'Sprint' = $4)
ORDER BY CASE WHEN p.owner_id IS NOT NULL AND p.chosen_option IS NULL THEN 0
              WHEN p.owner_id IS NULL THEN 1 ELSE 2 END,
  CASE WHEN p.chosen_option IS NULL THEN p.deadline END NULLS LAST, p.created_at DESC, p.id`,
		uuid.UUID(org), uuid.UUID(project), decisions, sprintID)
	if err != nil {
		return nil, fmt.Errorf("list project planning items: %w", err)
	}
	defer rows.Close()
	var out []entity.PlanningItem
	for rows.Next() {
		row, err := scanPlanningItem(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *Repo) PlanningItem(ctx context.Context, org, project, id entity.ID, lock bool) (entity.PlanningItem, error) {
	query := _readPlanningItem + " AND p.id=$3"
	if lock {
		query += " FOR UPDATE OF p"
	}
	return scanPlanningItem(postgres.Conn(ctx, r.pool).QueryRow(ctx, query, uuid.UUID(org), uuid.UUID(project), uuid.UUID(id)))
}

func scanPlanningItem(row pgx.Row) (entity.PlanningItem, error) {
	var out entity.PlanningItem
	var id uuid.UUID
	var owner uuid.NullUUID
	var name string
	var digest, input, comparison []byte
	err := row.Scan(&id, &out.CreatedAt, &digest, &input, &comparison, &owner, &name, &out.Deadline, &out.ChosenOption, &out.DecidedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, entity.ErrNotFound
	}
	if err != nil {
		return out, fmt.Errorf("read project planning item: %w", err)
	}
	out.ID = entity.ID(id)
	copy(out.InputHash[:], digest)
	if err := json.Unmarshal(input, &out.Input); err != nil {
		return out, fmt.Errorf("read plan input: %w", err)
	}
	if err := json.Unmarshal(comparison, &out.Comparison); err != nil {
		return out, fmt.Errorf("read stored plan comparison: %w", err)
	}
	out.Title = out.Input.Title
	if owner.Valid {
		out.Owner = &entity.PlanningOwner{ID: entity.ID(owner.UUID), Name: name}
	}
	return out, nil
}

func (r *Repo) CreatePlanningItem(ctx context.Context, org, project, actor entity.ID, item *entity.PlanningItem) (bool, error) {
	input, err := json.Marshal(item.Input)
	if err != nil {
		return false, err
	}
	comparison, err := json.Marshal(item.Comparison)
	if err != nil {
		return false, err
	}
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO view.project_planning
  (organization_id, project_id, id, created_by, created_at, input_hash, input, comparison)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
		uuid.UUID(org), uuid.UUID(project), uuid.UUID(item.ID), uuid.UUID(actor), item.CreatedAt, item.InputHash[:], input, comparison)
	if err != nil {
		return false, fmt.Errorf("create project planning item: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (r *Repo) PlanningOwners(ctx context.Context, org, project entity.ID) ([]entity.PlanningOwner, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT u.id, COALESCE(NULLIF(u.display_name, ''), u.id::text)
FROM org.app_user u
WHERE u.organization_id=$1 AND u.status='active' AND EXISTS (
  SELECT 1 FROM org.role_assignment a
  WHERE (a.organization_id,a.user_id) = (u.organization_id,u.id)
    AND a.role IN ('administrator','dev_lead','project_manager') AND a.revoked_at IS NULL
    AND a.team_id IS NULL AND a.service_id IS NULL AND (a.project_id IS NULL OR a.project_id=$2)
)
ORDER BY 2, u.id`, uuid.UUID(org), uuid.UUID(project))
	if err != nil {
		return nil, fmt.Errorf("list project planning owners: %w", err)
	}
	defer rows.Close()
	var owners []entity.PlanningOwner
	for rows.Next() {
		var owner entity.PlanningOwner
		var id uuid.UUID
		if err := rows.Scan(&id, &owner.Name); err != nil {
			return nil, err
		}
		owner.ID = entity.ID(id)
		owners = append(owners, owner)
	}
	return owners, rows.Err()
}

func (r *Repo) OpenPlanningDecision(ctx context.Context, org, project, id, owner entity.ID, deadline time.Time) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `UPDATE view.project_planning SET owner_id=$4, deadline=$5
 WHERE organization_id=$1 AND project_id=$2 AND id=$3`,
		uuid.UUID(org), uuid.UUID(project), uuid.UUID(id), uuid.UUID(owner), deadline)
	if err != nil {
		return fmt.Errorf("open project planning decision: %w", err)
	}
	return nil
}

func (r *Repo) ClosePlanningDecision(ctx context.Context, org, project, id entity.ID, option string, at time.Time) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `UPDATE view.project_planning SET chosen_option=$4, decided_at=$5
 WHERE organization_id=$1 AND project_id=$2 AND id=$3`,
		uuid.UUID(org), uuid.UUID(project), uuid.UUID(id), option, at)
	if err != nil {
		return fmt.Errorf("close project planning decision: %w", err)
	}
	return nil
}
