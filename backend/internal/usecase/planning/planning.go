package planning

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
)

const _taskLimit = 100

type Tasks interface {
	ListTasks(context.Context, entity.Subject, entity.Scope, entity.TaskViewQuery) (entity.TaskViewPage, error)
	ListSprints(context.Context, entity.Subject, entity.Scope, entity.SprintQuery) (entity.SprintPage, error)
	ProjectPlanningFacts(context.Context, entity.Subject, entity.Scope, entity.ID, []entity.ID, bool) (map[entity.ID]entity.PlanningTaskFacts, error)
	ProjectPlanningVisible(context.Context, entity.Subject, entity.Scope, entity.ID, []entity.ID) (map[entity.ID]bool, error)
}

type Store interface {
	PlanningItems(context.Context, entity.ID, entity.ID, bool, *entity.ID) ([]entity.PlanningItem, error)
	PlanningItem(context.Context, entity.ID, entity.ID, entity.ID, bool) (entity.PlanningItem, error)
	CreatePlanningItem(context.Context, entity.ID, entity.ID, entity.ID, *entity.PlanningItem) (bool, error)
	PlanningOwners(context.Context, entity.ID, entity.ID) ([]entity.PlanningOwner, error)
	OpenPlanningDecision(context.Context, entity.ID, entity.ID, entity.ID, entity.ID, time.Time) error
	ClosePlanningDecision(context.Context, entity.ID, entity.ID, entity.ID, string, time.Time) error
}

type Auditor interface {
	Record(context.Context, entity.AuditEvent) error
}

type UseCase struct {
	tasks  Tasks
	store  Store
	access usecase.Access
	tx     repo.Transactor
	clock  clock.Clock
	audit  Auditor
}

func New(tasks Tasks, store Store, access usecase.Access, tx repo.Transactor, c clock.Clock, audit Auditor) *UseCase {
	return &UseCase{tasks: tasks, store: store, access: access, tx: tx, clock: c, audit: audit}
}

func (u *UseCase) Get(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, sprint *entity.ID, decisions bool) (entity.ProjectPlanning, error) {
	_, err := u.access.Authorize(ctx, s, entity.AccessRequest{
		Operation: "getProjectPlanning", Action: "planning.manage", Area: entity.AreaRef{Kind: entity.AreaProject, ID: project}, Optional: true,
	})
	if err != nil && !errors.Is(err, entity.ErrForbidden) && !errors.Is(err, entity.ErrNotFound) {
		return entity.ProjectPlanning{}, err
	}
	out := entity.ProjectPlanning{CanManage: err == nil}
	var rows []entity.PlanningItem
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		rows, err = u.store.PlanningItems(ctx, s.OrganizationID, project, decisions, sprint)
		if err == nil && out.CanManage {
			out.Owners, err = u.store.PlanningOwners(ctx, s.OrganizationID, project)
		}
		return err
	})
	if err != nil {
		return out, err
	}
	out.Items, err = u.visibleItems(ctx, s, scope, project, rows, out.CanManage)
	if err != nil || decisions || !out.CanManage {
		return out, err
	}
	if sprint != nil {
		row, err := u.sprint(ctx, s, scope, project, *sprint)
		if err != nil {
			return out, err
		}
		out.Sprint = sprintRef(&row)
		out.Tasks, err = u.sprintCandidates(ctx, s, scope, project, &row)
		return out, err
	}
	page, err := u.tasks.ListTasks(ctx, s, scope, entity.TaskViewQuery{Project: &project, Sort: "-updated_at", Limit: _taskLimit})
	out.TasksTruncated = page.Next != nil
	for i := range page.Items {
		row := &page.Items[i]
		if row.Meaning != entity.MeaningDone && row.Meaning != entity.MeaningCancelled {
			task := entity.PlanningTask{ID: row.Version.TaskID, Key: row.Version.TaskKey, Title: row.Version.Title}
			task.Priority = entity.SourcePlanningPriority(row.Version.RawFields)
			if task.Priority != "" {
				task.PrioritySource = "source"
			}
			out.Tasks = append(out.Tasks, task)
		}
	}
	return out, err
}

func (u *UseCase) sprint(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID) (entity.SprintDetail, error) {
	page, err := u.tasks.ListSprints(ctx, s, scope, entity.SprintQuery{Project: &project, ID: &id})
	if err != nil {
		return entity.SprintDetail{}, err
	}
	if len(page.Items) == 0 {
		return entity.SprintDetail{}, entity.ErrNotFound
	}
	return page.Items[0], nil
}

func sprintRef(row *entity.SprintDetail) *entity.PlanningSprint {
	return &entity.PlanningSprint{ID: row.ID, Name: row.Name, Goal: row.Goal}
}

func (u *UseCase) sprintCandidates(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, row *entity.SprintDetail) ([]entity.PlanningTask, error) {
	ids := make([]entity.ID, 0, len(row.Tasks))
	for _, task := range row.Tasks {
		if sprintCandidate(&task) {
			ids = append(ids, task.ID)
		}
	}
	facts, err := u.tasks.ProjectPlanningFacts(ctx, s, scope, project, ids, false)
	if err != nil {
		return nil, err
	}
	var out []entity.PlanningTask
	for _, id := range ids {
		if row, ok := facts[id]; ok && row.InProject && !row.Done && !row.Cancelled {
			out = append(out, row.Task)
		}
	}
	return out, nil
}

func sprintCandidate(task *entity.SprintTask) bool {
	return task.InScope && task.Outcome != "completed" && task.Outcome != "cancelled"
}

func invalid(field, code, message string) error {
	return &entity.ValidationError{Fields: []entity.FieldError{{Field: field, Code: code, Detail: message}}}
}

func validatePlan(input *entity.PlanInput) error {
	input.Title, input.Goal = strings.TrimSpace(input.Title), strings.TrimSpace(input.Goal)
	if input.Title == "" || utf8.RuneCountInString(input.Title) > 160 {
		return invalid("/title", entity.FieldOutOfRange, "Введите название до 160 символов.")
	}
	if utf8.RuneCountInString(input.Goal) > 500 {
		return invalid("/goal", entity.FieldTooLong, "Сократите цель до 500 символов.")
	}
	if len(input.Tasks) < 2 || len(input.Tasks) > 12 || input.Slots < 1 || input.Slots > len(input.Tasks) || len(input.Dependencies) > 66 {
		return invalid("/tasks", entity.FieldOutOfRange, "Выберите от 2 до 12 задач и укажите, сколько из них войдёт в план.")
	}
	selected := make(map[entity.ID]bool, len(input.Tasks))
	for _, choice := range input.Tasks {
		if choice.ID.IsZero() || selected[choice.ID] {
			return invalid("/tasks", entity.FieldDuplicate, "Каждая задача может быть выбрана один раз.")
		}
		if choice.Priority != "" && choice.Priority != "high" && choice.Priority != "normal" && choice.Priority != "low" {
			return invalid("/tasks", entity.FieldNotAllowedValue, "Укажите высокий, обычный или низкий приоритет.")
		}
		selected[choice.ID] = true
	}
	edges := make(map[entity.PlanEdge]bool, len(input.Dependencies))
	for _, edge := range input.Dependencies {
		if !selected[edge.Task] || !selected[edge.Prerequisite] || edge.Task == edge.Prerequisite || edges[edge] {
			return invalid("/dependencies", entity.FieldNotAllowedValue, "Укажите разные задачи из выбранного набора. Связь между одной парой можно добавить один раз.")
		}
		edges[edge] = true
	}
	return nil
}

func (u *UseCase) Preview(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, input entity.PlanInput) (entity.PlanComparison, error) {
	if err := validatePlan(&input); err != nil {
		return entity.PlanComparison{}, err
	}
	return u.buildComparison(ctx, s, scope, project, &input)
}

func (u *UseCase) buildComparison(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, input *entity.PlanInput) (entity.PlanComparison, error) {
	ids := make([]entity.ID, 0, len(input.Tasks))
	for _, choice := range input.Tasks {
		ids = append(ids, choice.ID)
	}
	var sprint *entity.PlanningSprint
	if input.Sprint != nil {
		row, err := u.sprint(ctx, s, scope, project, *input.Sprint)
		if err != nil {
			return entity.PlanComparison{}, err
		}
		for _, id := range ids {
			if !slices.ContainsFunc(row.Tasks, func(task entity.SprintTask) bool { return task.ID == id && sprintCandidate(&task) }) {
				return entity.PlanComparison{}, entity.ErrNotFound
			}
		}
		sprint = sprintRef(&row)
	}
	chosen, err := u.tasks.ProjectPlanningFacts(ctx, s, scope, project, ids, true)
	if err != nil {
		return entity.PlanComparison{}, err
	}
	for _, id := range ids {
		for _, dependent := range chosen[id].Dependents {
			row, selected := chosen[dependent]
			if selected && !slices.Contains(row.Prerequisites, id) {
				row.Prerequisites = append(row.Prerequisites, id)
				chosen[dependent] = row
			}
		}
	}

	var external []entity.ID
	for _, id := range ids {
		row, ok := chosen[id]
		if !ok || !row.InProject {
			return entity.PlanComparison{}, entity.ErrNotFound
		}
		for _, prerequisite := range row.Prerequisites {
			if !slices.Contains(ids, prerequisite) && !slices.Contains(external, prerequisite) {
				external = append(external, prerequisite)
			}
		}
	}
	prerequisites, err := u.tasks.ProjectPlanningFacts(ctx, s, scope, project, external, false)
	if err != nil {
		return entity.PlanComparison{}, err
	}
	return comparison(input, sprint, chosen, prerequisites)
}

func (u *UseCase) Save(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID, input entity.PlanInput) (entity.PlanningItem, error) {
	if id.IsZero() {
		return entity.PlanningItem{}, invalid("/planning_id", entity.FieldInvalidFormat, "Укажите идентификатор варианта.")
	}
	if err := validatePlan(&input); err != nil {
		return entity.PlanningItem{}, err
	}
	raw, err := json.Marshal(input)
	if err != nil {
		return entity.PlanningItem{}, err
	}
	hash := sha256.Sum256(raw)
	stored, err := u.readItem(ctx, s, scope, project, id)
	if err == nil {
		return compareHash(stored, hash)
	}
	if !errors.Is(err, entity.ErrNotFound) {
		return entity.PlanningItem{}, err
	}
	result, err := u.buildComparison(ctx, s, scope, project, &input)
	if err != nil {
		return entity.PlanningItem{}, err
	}
	item := entity.PlanningItem{ID: id, Title: input.Title, CreatedAt: u.clock.Now().UTC().Truncate(time.Microsecond), Input: input, InputHash: hash, Comparison: result}
	var created bool
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		created, err = u.store.CreatePlanningItem(ctx, s.OrganizationID, project, s.UserID, &item)
		if err != nil || !created {
			return err
		}
		return u.record(ctx, s, project, id, "project_planning.create", nil)
	})
	if err != nil || created {
		return item, err
	}
	stored, err = u.readItem(ctx, s, scope, project, id)
	if err != nil {
		return stored, err
	}
	return compareHash(stored, hash)
}

func compareHash(row entity.PlanningItem, hash [32]byte) (entity.PlanningItem, error) {
	if row.InputHash != hash {
		return entity.PlanningItem{}, entity.ErrStateConflict
	}
	return row, nil
}
