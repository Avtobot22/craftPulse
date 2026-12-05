package view

import (
	"context"
	"maps"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _planningOperation = "getProjectPlanning"

func (u *UseCase) ProjectPlanningVisible(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, ids []entity.ID) (map[entity.ID]bool, error) {
	out := make(map[entity.ID]bool, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	_, ends, err := u.codeScope(ctx, s, scope, _planningOperation, ids)
	if err != nil {
		return nil, err
	}
	st, err := u.taskStructure(ctx, s.OrganizationID, scope, u.d.Clock.Now().UTC())
	if err != nil {
		return nil, err
	}
	for id, end := range ends {
		if end.Kind == entity.ObjectTask {
			out[id] = slices.Contains(st.projects[end.AreaID], project)
		}
	}
	return out, nil
}

func (u *UseCase) ProjectPlanningFacts(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, ids []entity.ID, withDependencies bool) (map[entity.ID]entity.PlanningTaskFacts, error) {
	if len(ids) == 0 {
		return map[entity.ID]entity.PlanningTaskFacts{}, nil
	}
	org := s.OrganizationID
	visible, ends, err := u.codeScope(ctx, s, scope, _planningOperation, ids)
	if err != nil {
		return nil, err
	}
	cut, err := u.taskCut(ctx, org, nil)
	if err != nil {
		return nil, err
	}
	st, err := u.taskStructure(ctx, org, scope, cut.asOf)
	if err != nil {
		return nil, err
	}
	facts, err := u.d.Tasks.Facts.TaskHierarchyFacts(ctx, visible, org, slices.Collect(maps.Keys(ends)), cut.seq, cut.asOf)
	if err != nil {
		return nil, err
	}
	read, err := u.taskRead(ctx, org, cut, st, visible.Areas())
	if err != nil {
		return nil, err
	}
	events := make(map[entity.ID][]entity.TaskEvent)
	for i := range facts.Events {
		e := &facts.Events[i]
		events[e.TaskID] = append(events[e.TaskID], *e)
	}
	out := make(map[entity.ID]entity.PlanningTaskFacts, len(facts.Tasks))
	for i := range facts.Tasks {
		task := &facts.Tasks[i]
		end := ends[task.TaskID]
		if end.Kind != entity.ObjectTask {
			continue
		}
		row, err := read.planningTaskFacts(ctx, project, task, end, events[task.TaskID], withDependencies)
		if err != nil {
			return nil, err
		}
		out[task.TaskID] = row
	}
	return out, nil
}

func (r *taskRead) planningTaskFacts(ctx context.Context, project entity.ID, task *entity.TaskVersion, end entity.LinkEnd, events []entity.TaskEvent, withDependencies bool) (entity.PlanningTaskFacts, error) {
	view, facts, err := r.summary(ctx, task, end.InstanceID, events)
	if err != nil {
		return entity.PlanningTaskFacts{}, err
	}
	workflow := epicWorkflowFor(facts.Mapping, end.InstanceID, r.statusCategories[task.AreaID])
	completion := workflow.completion(&task.StatusNativeID, &task.ResolutionNative)
	row := entity.PlanningTaskFacts{
		Task: planningTaskFromVersion(task), InProject: slices.Contains(r.structure.projects[task.AreaID], project),
		Done:      completion == entity.EpicCompletionDone,
		Cancelled: completion == entity.EpicCompletionTerminal || view.Meaning == entity.MeaningCancelled,
	}
	if !withDependencies || !row.InProject {
		return row, nil
	}
	relations, err := sourceTaskRelations(task)
	if err != nil {
		return row, err
	}
	type dependency struct {
		native       string
		prerequisite bool
	}
	var dependencies []dependency
	var natives []string
	for _, relation := range relations {
		prerequisite := explicitPrerequisite(relation.Label)
		if prerequisite || explicitDependent(relation.Label) {
			natives = append(natives, relation.NativeID)
			dependencies = append(dependencies, dependency{native: relation.NativeID, prerequisite: prerequisite})
		}
	}
	if len(natives) == 0 {
		return row, nil
	}
	ids, err := r.uc.d.Tasks.Facts.TaskIDsBySource(ctx, r.org, end.InstanceID, end.NativeNS, natives, r.cut.seq)
	if err != nil {
		return row, err
	}
	for _, relation := range dependencies {
		id, found := ids[relation.native]
		if !found {
			row.UnknownDependencies = row.UnknownDependencies || relation.prerequisite
			continue
		}
		if id == task.TaskID {
			continue
		}
		if relation.prerequisite {
			if !slices.Contains(row.Prerequisites, id) {
				row.Prerequisites = append(row.Prerequisites, id)
			}
		} else if !slices.Contains(row.Dependents, id) {
			row.Dependents = append(row.Dependents, id)
		}
	}
	return row, nil
}

func explicitPrerequisite(label string) bool {
	switch strings.ToLower(strings.TrimSpace(label)) {
	case "is blocked by", "blocked by", "depends on", "blocked by issue", "заблокировано задачей", "блокируется", "зависит от", "зависит от задачи":
		return true
	default:
		return false
	}
}

func explicitDependent(label string) bool {
	switch strings.ToLower(strings.TrimSpace(label)) {
	case "blocks", "is prerequisite for", "is depended on by", "блокирует", "предшествует":
		return true
	default:
		return false
	}
}

func planningTaskFromVersion(task *entity.TaskVersion) entity.PlanningTask {
	priority := entity.SourcePlanningPriority(task.RawFields)
	out := entity.PlanningTask{ID: task.TaskID, Key: task.TaskKey, Title: task.Title, Priority: priority}
	if priority != "" {
		out.PrioritySource = "source"
	}
	return out
}
