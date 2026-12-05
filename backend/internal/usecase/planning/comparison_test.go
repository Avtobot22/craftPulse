package planning

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestComparisonUsesGoalAndRealPrerequisites(t *testing.T) {
	t.Parallel()
	goal, base, followA, followB, missing, done := entity.ID{1}, entity.ID{2}, entity.ID{3}, entity.ID{4}, entity.ID{5}, entity.ID{6}
	chosen := map[entity.ID]entity.PlanningTaskFacts{}
	for _, id := range []entity.ID{goal, base, followA, followB} {
		chosen[id] = entity.PlanningTaskFacts{Task: entity.PlanningTask{ID: id}, InProject: true}
	}
	chosen[goal] = entity.PlanningTaskFacts{Task: entity.PlanningTask{ID: goal, Priority: "Highest", PrioritySource: "source"}, InProject: true, Prerequisites: []entity.ID{done}}
	chosen[followA] = entity.PlanningTaskFacts{Task: entity.PlanningTask{ID: followA}, InProject: true, Prerequisites: []entity.ID{base}}
	chosen[followB] = entity.PlanningTaskFacts{Task: entity.PlanningTask{ID: followB}, InProject: true, Prerequisites: []entity.ID{missing}}
	input := entity.PlanInput{
		Goal: "Consultation notes", Slots: 1,
		Tasks: []entity.PlanTaskChoice{{ID: goal, GoalAligned: true}, {ID: base}, {ID: followA}, {ID: followB}},
	}
	result, err := comparison(&input, &entity.PlanningSprint{Goal: "Record the decision"}, chosen, map[entity.ID]entity.PlanningTaskFacts{
		done: {Task: entity.PlanningTask{ID: done}, Done: true},
	})
	require.NoError(t, err)
	require.Equal(t, "Record the decision", result.Goal)
	require.Len(t, result.Options, 2)
	require.Equal(t, goal, result.Options[0].Tasks[0].ID)
	require.Equal(t, base, result.Options[1].Tasks[0].ID)
	require.Equal(t, 1, result.Options[0].GoalCount)
	require.Equal(t, 0, result.Options[1].GoalCount)
	require.Len(t, result.Dependencies, 2)
	require.True(t, result.Dependencies[0].Satisfied)
	require.Equal(t, followB, result.Unavailable[0].ID)
}

func TestComparisonHandlesCyclesAndManualPrerequisites(t *testing.T) {
	t.Parallel()
	a, b, c := entity.ID{1}, entity.ID{2}, entity.ID{3}
	input := entity.PlanInput{
		Slots: 2, Tasks: []entity.PlanTaskChoice{{ID: a, Priority: "high"}, {ID: b}, {ID: c}},
		Dependencies: []entity.PlanEdge{{Task: a, Prerequisite: b}},
	}
	chosen := map[entity.ID]entity.PlanningTaskFacts{
		a: {Task: entity.PlanningTask{ID: a}, InProject: true},
		b: {Task: entity.PlanningTask{ID: b}, InProject: true},
		c: {Task: entity.PlanningTask{ID: c}, InProject: true},
	}
	result, err := comparison(&input, nil, chosen, nil)
	require.NoError(t, err)
	require.Equal(t, "manual", result.Dependencies[0].Source)
	for _, opt := range result.Options {
		require.Len(t, opt.Tasks, 2)
		require.Equal(t, b, opt.Tasks[0].ID)
		require.Equal(t, a, opt.Tasks[1].ID)
		require.Equal(t, "manual", opt.Tasks[1].PrioritySource)
	}
	input.Dependencies = append(input.Dependencies, entity.PlanEdge{Task: b, Prerequisite: a})
	_, err = comparison(&input, nil, chosen, nil)
	var invalid *entity.ValidationError
	require.ErrorAs(t, err, &invalid)
	require.Equal(t, "/dependencies", invalid.Fields[0].Field)
}
