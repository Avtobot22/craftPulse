package planning

import (
	"cmp"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type planGraph struct {
	choices     map[entity.ID]entity.PlanTaskChoice
	facts       map[entity.ID]entity.PlanningTaskFacts
	edges       map[entity.ID][]entity.ID
	unavailable map[entity.ID]bool
}

func (g *planGraph) reaches(from, to entity.ID, seen map[entity.ID]bool) bool {
	if seen[from] {
		return false
	}
	seen[from] = true
	return slices.ContainsFunc(g.edges[from], func(id entity.ID) bool {
		return id == to || g.reaches(id, to, seen)
	})
}

func comparison(input *entity.PlanInput, sprint *entity.PlanningSprint, chosen, external map[entity.ID]entity.PlanningTaskFacts) (entity.PlanComparison, error) {
	out := entity.PlanComparison{Sprint: sprint, Goal: input.Goal, Slots: input.Slots}
	if sprint != nil && sprint.Goal != "" {
		out.Goal = sprint.Goal
	}
	g := planGraph{
		choices: make(map[entity.ID]entity.PlanTaskChoice, len(chosen)),
		facts:   chosen, edges: make(map[entity.ID][]entity.ID),
		unavailable: make(map[entity.ID]bool),
	}
	for _, choice := range input.Tasks {
		row, ok := chosen[choice.ID]
		if !ok || !row.InProject {
			return out, entity.ErrNotFound
		}
		if row.Done || row.Cancelled {
			return out, invalid("/tasks", entity.FieldNotAllowedValue, "Варианты строятся для незавершённых задач.")
		}
		if choice.GoalAligned && out.Goal == "" {
			return out, invalid("/goal", entity.FieldRequired, "Укажите цель, чтобы отметить связанные с ней задачи.")
		}
		if choice.Priority != "" {
			row.Task.Priority, row.Task.PrioritySource = choice.Priority, "manual"
		}
		chosen[choice.ID], g.choices[choice.ID] = row, choice
		g.unavailable[choice.ID] = row.UnknownDependencies
	}
	for _, choice := range input.Tasks {
		for _, id := range chosen[choice.ID].Prerequisites {
			row, selected := chosen[id]
			if !selected {
				var visible bool
				row, visible = external[id]
				if !visible {
					g.unavailable[choice.ID] = true
					continue
				}
			}
			out.Dependencies = append(out.Dependencies, entity.PlanningDependency{
				Task: chosen[choice.ID].Task, Prerequisite: row.Task, Satisfied: row.Done, Source: "source",
			})
			if selected {
				g.edges[choice.ID] = append(g.edges[choice.ID], id)
			} else if !row.Done {
				g.unavailable[choice.ID] = true
			}
		}
	}
	for _, edge := range input.Dependencies {
		if slices.Contains(g.edges[edge.Task], edge.Prerequisite) {
			continue
		}
		if g.reaches(edge.Prerequisite, edge.Task, make(map[entity.ID]bool)) {
			return out, invalid("/dependencies", entity.FieldNotAllowedValue, "Связь образует цикл зависимостей.")
		}
		g.edges[edge.Task] = append(g.edges[edge.Task], edge.Prerequisite)
		out.Dependencies = append(out.Dependencies, entity.PlanningDependency{
			Task: chosen[edge.Task].Task, Prerequisite: chosen[edge.Prerequisite].Task, Source: "manual",
		})
	}
	for _, choice := range input.Tasks {
		for _, other := range input.Tasks {
			if g.reaches(choice.ID, other.ID, make(map[entity.ID]bool)) &&
				(g.unavailable[other.ID] || g.reaches(other.ID, other.ID, make(map[entity.ID]bool))) {
				g.unavailable[choice.ID] = true
				break
			}
		}
		if g.unavailable[choice.ID] {
			out.Unavailable = append(out.Unavailable, chosen[choice.ID].Task)
		}
	}
	out.Options = []entity.PlanningOption{
		g.option(entity.PlanGoalFirst, input.Slots),
		g.option(entity.PlanUnblockFirst, input.Slots),
	}
	return out, nil
}

func (g *planGraph) option(strategy string, slots int) entity.PlanningOption {
	out := entity.PlanningOption{Key: strategy}
	goal := map[entity.ID]bool{}
	unlocks := map[entity.ID]int{}
	for a, choice := range g.choices {
		goal[a] = goal[a] || choice.GoalAligned
		if g.unavailable[a] {
			continue
		}
		for b := range g.choices {
			if g.reaches(a, b, make(map[entity.ID]bool)) {
				goal[b] = goal[b] || choice.GoalAligned
				unlocks[b]++
			}
		}
	}
	order := make([]entity.ID, 0, len(g.choices))
	for id := range g.choices {
		order = append(order, id)
	}
	slices.SortFunc(order, func(a, b entity.ID) int {
		ta, tb := g.facts[a].Task, g.facts[b].Task
		priority := cmp.Compare(planPriority(tb.Priority), planPriority(ta.Priority))
		goalOrder := 0
		if goal[a] != goal[b] {
			goalOrder = 1
			if goal[a] {
				goalOrder = -1
			}
		}
		unlockOrder := cmp.Compare(unlocks[b], unlocks[a])
		reasons := cmp.Or(goalOrder, priority, unlockOrder)
		if strategy == entity.PlanUnblockFirst {
			reasons = cmp.Or(unlockOrder, priority, goalOrder)
		}
		return cmp.Or(reasons, cmp.Compare(ta.Key, tb.Key), cmp.Compare(a.String(), b.String()))
	})
	planned := make(map[entity.ID]bool, slots)
	for range slots {
		next := slices.IndexFunc(order, func(id entity.ID) bool {
			return !planned[id] && !g.unavailable[id] && !slices.ContainsFunc(g.edges[id], func(dependency entity.ID) bool { return !planned[dependency] })
		})
		if next < 0 {
			break
		}
		id := order[next]
		planned[id] = true
		out.Tasks = append(out.Tasks, g.facts[id].Task)
		if g.choices[id].GoalAligned {
			out.GoalCount++
		}
	}
	for _, id := range order {
		if !planned[id] {
			out.Deferred = append(out.Deferred, g.facts[id].Task)
		}
	}
	return out
}

func planPriority(value string) int {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "highest", "blocker", "critical", "критический", "наивысший":
		return 4
	case "high", "major", "высокий":
		return 3
	case "normal", "medium", "обычный", "средний":
		return 2
	case "low", "minor", "низкий":
		return 1
	case "lowest", "trivial", "самый низкий", "наименьший":
		return 0
	default:
		// Unknown priority participates only as a neutral tie-break.
		return 2
	}
}
