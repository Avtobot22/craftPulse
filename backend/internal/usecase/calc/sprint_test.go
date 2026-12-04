package calc

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestSprintBoundariesAndLateScopeEvent(t *testing.T) {
	t.Parallel()
	from := time.Date(2026, 8, 1, 10, 0, 0, 0, time.FixedZone("test board", 3*3600))
	deadline, closed := from.Add(13*24*time.Hour), from.Add(14*24*time.Hour)
	sprint := entity.Sprint{
		Start: &from, PlannedEnd: &deadline, Closed: &closed, State: "closed",
		PlanComplete: true, HistoryThrough: &closed, EstimateUnit: "points",
	}
	one, two, three, four := entity.ID{1}, entity.ID{2}, entity.ID{3}, entity.ID{4}
	tasks := map[entity.ID]entity.SprintTask{}
	for i, id := range []entity.ID{one, two, three, four} {
		tasks[id] = entity.SprintTask{SprintTaskRef: entity.SprintTaskRef{ID: id, Key: string(rune('A' + i))}, Relation: "task"}
	}
	events := []entity.SprintEvent{
		{TaskID: one, At: from, Kind: "added", Status: "open", Estimate: new(3.0)},
		{TaskID: two, At: from, Kind: "added", Status: "open", Estimate: new(5.0)},
		{TaskID: three, At: from, Kind: "removed", Order: 2},
		{TaskID: three, At: from, Kind: "added", Status: "open", Order: 1},
		{TaskID: four, At: from.Add(time.Second), Kind: "added", Status: "open"},
		{TaskID: four, At: from.Add(time.Hour), Kind: "removed"},
		{TaskID: four, At: from.Add(2 * time.Hour), Kind: "added", Estimate: new(8.0)},
		{TaskID: one, At: deadline, Kind: "status", Status: "completed"},
		{TaskID: one, At: closed, Kind: "status", Status: "open", Order: 2},
		{TaskID: two, At: closed, Kind: "status", Status: "cancelled"},
		{TaskID: four, At: closed, Kind: "status", Status: "completed"},
		{TaskID: two, At: closed.Add(time.Second), Kind: "status", Status: "completed"},
		// Received later, but ordered after the reopen at the exact same source time.
		{TaskID: one, At: closed, Kind: "status", Status: "completed", Order: 3},
	}
	calculator := &UseCase{}
	got := calculator.SummarizeSprint(sprint, events[:len(events)-1], tasks, closed.Add(time.Hour), false)
	require.Equal(t, "closed", got.ResultKind)
	require.Equal(t, &closed, got.ResultAt)
	require.Equal(t, new(2), got.Metrics.Planned)
	require.Equal(t, new(2), got.Metrics.AddOperations)
	require.Equal(t, new(1), got.Metrics.AddedTasks)
	require.Equal(t, new(1), got.Metrics.RemoveOperations)
	require.Equal(t, new(1), got.Metrics.ChangedTasks)
	require.Equal(t, new(0), got.Metrics.Completed)
	require.Equal(t, new(2), got.Metrics.Remaining)
	require.Equal(t, new(1), got.Metrics.AddedCompleted)
	require.Equal(t, new(8.0), got.Metrics.PlannedEstimate)
	require.NotNil(t, got.DueMetrics)
	require.Equal(t, new(1), got.DueMetrics.Completed)
	require.Len(t, got.Tasks, 3)
	require.Equal(t, "reopened", got.Tasks[0].Outcome)
	require.Equal(t, "cancelled", got.Tasks[1].Outcome)
	require.Equal(t, entity.SprintPoint{At: closed, Scope: 3, Done: 1}, got.Points[len(got.Points)-1])

	got = calculator.SummarizeSprint(sprint, events, tasks, closed.Add(24*time.Hour), false)
	require.Equal(t, new(1), got.Metrics.Completed)
	require.Equal(t, new(0.5), got.Metrics.CompletionRatio)
	require.Equal(t, new(0.5), got.Metrics.RemainingRatio)

	sprint.State, sprint.Closed = "active", nil
	forecast := calculator.SummarizeSprint(sprint, events, tasks, closed, false)
	require.Equal(t, "forecast", forecast.ResultKind)
	require.Equal(t, &deadline, forecast.ResultAt)
	require.Equal(t, new(1), forecast.Metrics.Completed)
}

func TestSprintCoverageAndDeduplicatedProject(t *testing.T) {
	t.Parallel()
	shared, delivered := entity.ID{11}, entity.ID{12}
	first := entity.SprintDetail{Metrics: entity.SprintMetrics{
		Planned: new(2), Completed: new(1), AddOperations: new(1), RemoveOperations: new(0), Coverage: "complete",
	}, Tasks: []entity.SprintTask{
		{SprintTaskRef: entity.SprintTaskRef{ID: shared}, Planned: true, Outcome: "unfinished"},
		{SprintTaskRef: entity.SprintTaskRef{ID: delivered}, Planned: true, Outcome: "completed"},
	}}
	second := entity.SprintDetail{Metrics: entity.SprintMetrics{
		Planned: new(1), Completed: new(1), AddOperations: new(2), RemoveOperations: new(1), Coverage: "complete",
	}, Tasks: []entity.SprintTask{
		{SprintTaskRef: entity.SprintTaskRef{ID: shared}, Added: true, InScope: true, Outcome: "completed"},
		{SprintTaskRef: entity.SprintTaskRef{ID: delivered}, Planned: true, Outcome: "completed"},
	}}
	calculator := &UseCase{}
	combined := calculator.SummarizeProjectSprints([]entity.SprintDetail{first, second}, false)
	require.Equal(t, new(2), combined.Planned)
	require.Equal(t, new(1), combined.Completed)
	require.Equal(t, new(1), combined.Remaining)
	require.Equal(t, new(0), combined.AddedCompleted)
	require.Equal(t, new(1), combined.AddedTasks)
	require.Equal(t, new(1), combined.ChangedTasks)
	require.Equal(t, new(3), combined.AddOperations)

	second.Metrics = entity.SprintMetrics{Coverage: "incomplete", CoverageReason: "plan_unconfirmed"}
	partial := calculator.SummarizeProjectSprints([]entity.SprintDetail{first, second}, false)
	require.Nil(t, partial.Planned)
	require.Nil(t, partial.CompletionRatio)
	require.Equal(t, "plan_unconfirmed", partial.CoverageReason)
}
