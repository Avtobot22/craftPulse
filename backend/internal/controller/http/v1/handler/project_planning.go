package handler

import (
	"context"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type planningService interface {
	Get(context.Context, entity.Subject, entity.Scope, entity.ID, *entity.ID, bool) (entity.ProjectPlanning, error)
	Preview(context.Context, entity.Subject, entity.Scope, entity.ID, entity.PlanInput) (entity.PlanComparison, error)
	Save(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, entity.PlanInput) (entity.PlanningItem, error)
	SetDecision(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, entity.PlanningDecisionInput) (entity.PlanningItem, error)
}

type projectPlanning struct{ uc planningService }

func (h *projectPlanning) GetProjectPlanning(ctx context.Context, req openapi.GetProjectPlanningRequestObject) (openapi.GetProjectPlanningResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	decisions := req.Params.Mode != nil && string(*req.Params.Mode) == "decisions"
	if req.Params.Mode != nil && !decisions && string(*req.Params.Mode) != "plans" {
		return nil, errMalformedPage
	}
	row, err := h.uc.Get(ctx, s, scope, entity.ID(req.ProjectId), (*entity.ID)(req.Params.SprintId), decisions)
	if err != nil {
		return nil, err
	}
	out := openapi.ProjectPlanning{
		CanManage: row.CanManage, TasksTruncated: row.TasksTruncated, Sprint: planningSprintBody(row.Sprint),
		Tasks: planningTasksBody(row.Tasks), Items: make([]openapi.ProjectPlanningItem, len(row.Items)),
		Owners: make([]openapi.ProjectPlanningOwner, len(row.Owners)),
	}
	for i := range row.Items {
		out.Items[i] = planningItemBody(&row.Items[i])
	}
	for i := range row.Owners {
		out.Owners[i] = planningOwnerBody(&row.Owners[i])
	}
	return openapi.GetProjectPlanning200JSONResponse(out), nil
}

func (h *projectPlanning) PreviewProjectPlanning(ctx context.Context, req openapi.PreviewProjectPlanningRequestObject) (openapi.PreviewProjectPlanningResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, errMalformedPage
	}
	row, err := h.uc.Preview(ctx, s, scope, entity.ID(req.ProjectId), planningInput(req.Body))
	if err != nil {
		return nil, err
	}
	return openapi.PreviewProjectPlanning200JSONResponse(planningComparisonBody(&row)), nil
}

func (h *projectPlanning) PutProjectPlanning(ctx context.Context, req openapi.PutProjectPlanningRequestObject) (openapi.PutProjectPlanningResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, errMalformedPage
	}
	row, err := h.uc.Save(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.PlanningId), planningInput(req.Body))
	if err != nil {
		return nil, err
	}
	return openapi.PutProjectPlanning200JSONResponse(planningItemBody(&row)), nil
}

func (h *projectPlanning) PutProjectPlanningDecision(ctx context.Context, req openapi.PutProjectPlanningDecisionRequestObject) (openapi.PutProjectPlanningDecisionResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, errMalformedPage
	}
	input := entity.PlanningDecisionInput{Owner: (*entity.ID)(req.Body.OwnerId), Deadline: req.Body.Deadline}
	if req.Body.Option != nil {
		input.Option = string(*req.Body.Option)
	}
	row, err := h.uc.SetDecision(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.PlanningId), input)
	if err != nil {
		return nil, err
	}
	return openapi.PutProjectPlanningDecision200JSONResponse(planningItemBody(&row)), nil
}

func planningInput(body *openapi.ProjectPlanInput) entity.PlanInput {
	out := entity.PlanInput{Title: body.Title, Slots: body.Slots, Sprint: (*entity.ID)(body.SprintId)}
	if body.Goal != nil {
		out.Goal = *body.Goal
	}
	for _, task := range body.Tasks {
		choice := entity.PlanTaskChoice{ID: entity.ID(task.TaskId), GoalAligned: task.GoalAligned}
		if task.Priority != nil {
			choice.Priority = string(*task.Priority)
		}
		out.Tasks = append(out.Tasks, choice)
	}
	if body.Dependencies != nil {
		for _, edge := range *body.Dependencies {
			out.Dependencies = append(out.Dependencies, entity.PlanEdge{Task: entity.ID(edge.TaskId), Prerequisite: entity.ID(edge.PrerequisiteId)})
		}
	}
	return out
}

func planningSprintBody(row *entity.PlanningSprint) *openapi.ProjectPlanningSprint {
	if row == nil {
		return nil
	}
	return &openapi.ProjectPlanningSprint{Id: uuid.UUID(row.ID), Name: row.Name, Goal: nonemptySprintValue(row.Goal)}
}

func planningTasksBody(rows []entity.PlanningTask) []openapi.ProjectPlanningTask {
	out := make([]openapi.ProjectPlanningTask, len(rows))
	for i, row := range rows {
		out[i] = planningTaskBody(row)
	}
	return out
}

func planningTaskBody(row entity.PlanningTask) openapi.ProjectPlanningTask {
	out := openapi.ProjectPlanningTask{Id: uuid.UUID(row.ID), Key: row.Key, Title: row.Title, Priority: nonemptySprintValue(row.Priority)}
	if row.PrioritySource != "" {
		out.PrioritySource = new(openapi.ProjectPlanningTaskPrioritySource(row.PrioritySource))
	}
	return out
}

func planningOwnerBody(row *entity.PlanningOwner) openapi.ProjectPlanningOwner {
	return openapi.ProjectPlanningOwner{Id: uuid.UUID(row.ID), Name: row.Name}
}

func planningComparisonBody(row *entity.PlanComparison) openapi.ProjectPlanComparison {
	out := openapi.ProjectPlanComparison{
		Sprint: planningSprintBody(row.Sprint), Goal: nonemptySprintValue(row.Goal), Slots: row.Slots,
		Dependencies: make([]openapi.ProjectPlanningDependency, len(row.Dependencies)), Options: make([]openapi.ProjectPlanningOption, len(row.Options)),
	}
	if len(row.Unavailable) > 0 {
		out.Unavailable = new(planningTasksBody(row.Unavailable))
	}
	for i := range row.Dependencies {
		edge := &row.Dependencies[i]
		out.Dependencies[i] = openapi.ProjectPlanningDependency{
			Task: planningTaskBody(edge.Task), Prerequisite: planningTaskBody(edge.Prerequisite),
			Satisfied: edge.Satisfied, Source: openapi.ProjectPlanningDependencySource(edge.Source),
		}
	}
	for i, option := range row.Options {
		out.Options[i] = openapi.ProjectPlanningOption{
			Key: openapi.ProjectPlanningOptionKey(option.Key), GoalCount: option.GoalCount,
			Tasks: planningTasksBody(option.Tasks), Deferred: planningTasksBody(option.Deferred),
		}
	}
	return out
}

func planningItemBody(row *entity.PlanningItem) openapi.ProjectPlanningItem {
	out := openapi.ProjectPlanningItem{
		Id: uuid.UUID(row.ID), Title: row.Title, CreatedAt: row.CreatedAt, Comparison: planningComparisonBody(&row.Comparison),
		State: openapi.ProjectPlanningItemState(row.State()), Deadline: row.Deadline, DecidedAt: row.DecidedAt, CanDecide: new(row.CanDecide),
	}
	if row.Owner != nil {
		out.Owner = new(planningOwnerBody(row.Owner))
	}
	if row.ChosenOption != "" {
		out.ChosenOption = new(openapi.ProjectPlanningItemChosenOption(row.ChosenOption))
	}
	return out
}
