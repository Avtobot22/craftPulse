package planning

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

func (u *UseCase) visibleItems(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, items []entity.PlanningItem, manage bool) ([]entity.PlanningItem, error) {
	var ids []entity.ID
	sprints := map[entity.ID]bool{}
	for i := range items {
		item := &items[i]
		for _, task := range item.Input.Tasks {
			ids = append(ids, task.ID)
		}
		for j := range item.Comparison.Dependencies {
			ids = append(ids, item.Comparison.Dependencies[j].Prerequisite.ID)
		}
		if item.Input.Sprint != nil {
			sprints[*item.Input.Sprint] = false
		}
	}
	slices.SortFunc(ids, func(a, b entity.ID) int { return slices.Compare(a[:], b[:]) })
	visible, err := u.tasks.ProjectPlanningVisible(ctx, s, scope, project, slices.Compact(ids))
	if err != nil {
		return nil, err
	}
	for id := range sprints {
		if _, err := u.sprint(ctx, s, scope, project, id); err != nil {
			if errors.Is(err, entity.ErrNotFound) {
				continue
			}
			return nil, err
		}
		sprints[id] = true
	}
	out := make([]entity.PlanningItem, 0, len(items))
	for i := range items {
		item := &items[i]
		if item.Input.Sprint != nil && !sprints[*item.Input.Sprint] ||
			slices.ContainsFunc(item.Input.Tasks, func(task entity.PlanTaskChoice) bool { return !visible[task.ID] }) ||
			slices.ContainsFunc(item.Comparison.Dependencies, func(edge entity.PlanningDependency) bool {
				_, ok := visible[edge.Prerequisite.ID]
				return !ok
			}) {
			continue
		}
		item.CanDecide = manage && item.State() == entity.PlanningOpen && s.UserID == item.Owner.ID
		out = append(out, *item)
	}
	return out, nil
}

func (u *UseCase) readItem(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID) (entity.PlanningItem, error) {
	var item entity.PlanningItem
	err := u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		item, err = u.store.PlanningItem(ctx, s.OrganizationID, project, id, false)
		return err
	})
	if err != nil {
		return entity.PlanningItem{}, err
	}
	visible, err := u.visibleItems(ctx, s, scope, project, []entity.PlanningItem{item}, true)
	if err != nil {
		return entity.PlanningItem{}, err
	}
	if len(visible) == 0 {
		return entity.PlanningItem{}, entity.ErrNotFound
	}
	return visible[0], nil
}

func (u *UseCase) SetDecision(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID, input entity.PlanningDecisionInput) (entity.PlanningItem, error) {
	item, err := u.readItem(ctx, s, scope, project, id)
	if err != nil {
		return item, err
	}
	if input.Option != "" {
		if input.Owner != nil || input.Deadline != nil || (input.Option != entity.PlanGoalFirst && input.Option != entity.PlanUnblockFirst) {
			return item, invalid("/option", entity.FieldNotAllowedValue, "Выберите один из сохранённых вариантов.")
		}
		return u.closeDecision(ctx, s, project, id, input.Option)
	}
	if input.Owner == nil || input.Owner.IsZero() || input.Deadline == nil {
		return item, invalid("/owner_id", entity.FieldRequired, "Укажите ответственного и срок принятия решения.")
	}
	deadline := input.Deadline.UTC().Truncate(time.Microsecond)
	if item.Owner != nil && item.Owner.ID == *input.Owner && item.Deadline.Equal(deadline) {
		return item, nil
	}
	if !deadline.After(u.clock.Now()) {
		return item, invalid("/deadline", entity.FieldOutOfRange, "Срок принятия решения должен быть в будущем.")
	}
	if item.State() != entity.PlanningDraft {
		return item, entity.ErrStateConflict
	}
	if err := u.checkOwner(ctx, s, project, *input.Owner, &item); err != nil {
		return item, err
	}
	return u.openDecision(ctx, s, project, id, *input.Owner, deadline)
}

func (u *UseCase) checkOwner(ctx context.Context, s entity.Subject, project, ownerID entity.ID, item *entity.PlanningItem) error {
	owner := entity.Subject{OrganizationID: s.OrganizationID, UserID: ownerID}
	scope, err := u.access.Authorize(ctx, owner, entity.AccessRequest{
		Operation: "putProjectPlanningDecision", Action: "planning.manage", Area: entity.AreaRef{Kind: entity.AreaProject, ID: project}, Optional: true,
	})
	if errors.Is(err, entity.ErrNotFound) || errors.Is(err, entity.ErrForbidden) {
		return invalid("/owner_id", entity.FieldOutsideScope, "Ответственный должен иметь право принимать решения по этому проекту.")
	}
	if err != nil {
		return err
	}
	visible, err := u.visibleItems(ctx, owner, scope, project, []entity.PlanningItem{*item}, true)
	if err != nil {
		return err
	}
	if len(visible) == 0 {
		return invalid("/owner_id", entity.FieldOutsideScope, "Ответственному нужен доступ к спринту и задачам плана.")
	}
	return nil
}

func (u *UseCase) openDecision(ctx context.Context, s entity.Subject, project, id, ownerID entity.ID, deadline time.Time) (entity.PlanningItem, error) {
	var row entity.PlanningItem
	org := s.OrganizationID
	err := u.tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		row, err = u.store.PlanningItem(ctx, org, project, id, true)
		if err != nil {
			return err
		}
		if row.Owner != nil {
			if row.Owner.ID == ownerID && row.Deadline.Equal(deadline) {
				row.CanDecide = row.State() == entity.PlanningOpen && row.Owner.ID == s.UserID
				return nil
			}
			return entity.ErrStateConflict
		}
		owners, err := u.store.PlanningOwners(ctx, org, project)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(owners, func(owner entity.PlanningOwner) bool { return owner.ID == ownerID })
		if i < 0 {
			return invalid("/owner_id", entity.FieldOutsideScope, "Выберите действующего ответственного проекта.")
		}
		row.Owner, row.Deadline, row.CanDecide = &owners[i], &deadline, ownerID == s.UserID
		if err := u.store.OpenPlanningDecision(ctx, org, project, id, ownerID, deadline); err != nil {
			return err
		}
		return u.record(ctx, s, project, id, "project_planning.request_decision", map[string]any{"owner_id": ownerID, "deadline": deadline})
	})
	return row, err
}

func (u *UseCase) closeDecision(ctx context.Context, s entity.Subject, project, id entity.ID, option string) (entity.PlanningItem, error) {
	var row entity.PlanningItem
	org := s.OrganizationID
	err := u.tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		row, err = u.store.PlanningItem(ctx, org, project, id, true)
		if err != nil {
			return err
		}
		if row.Owner == nil {
			return entity.ErrStateConflict
		}
		if row.Owner.ID != s.UserID {
			return entity.ErrForbidden
		}
		if row.ChosenOption != "" {
			if row.ChosenOption == option {
				return nil
			}
			return entity.ErrStateConflict
		}
		at := u.clock.Now().UTC().Truncate(time.Microsecond)
		row.ChosenOption, row.DecidedAt = option, &at
		if err := u.store.ClosePlanningDecision(ctx, org, project, id, option, at); err != nil {
			return err
		}
		return u.record(ctx, s, project, id, "project_planning.decide", map[string]any{"option": option})
	})
	return row, err
}

func (u *UseCase) record(ctx context.Context, s entity.Subject, project, id entity.ID, operation string, details map[string]any) error {
	return u.audit.Record(ctx, entity.AuditEvent{
		OrganizationID: s.OrganizationID, ActorKind: entity.ActorUser, ActorID: s.UserID, Operation: operation,
		ObjectKind: "project_planning", ObjectID: id, AreaID: project, Outcome: entity.AuditSucceeded,
		CorrelationID: entity.ID(logger.CorrelationID(ctx)), Details: details,
	})
}
