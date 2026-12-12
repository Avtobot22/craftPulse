package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestProjectActivityCountsBeforePaginationAndExcludesFuture(t *testing.T) {
	t.Parallel()
	monday := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	event := func(at time.Time, kind entity.ObjectKind, id byte) entity.TaskHistoryEvent {
		return entity.TaskHistoryEvent{EventTime: at, Object: entity.ObjectRef{Kind: kind, ID: entity.ID{id}}}
	}
	cut := monday.Add(time.Hour)
	page := entity.TaskEventPage{Items: []entity.TaskHistoryEvent{
		event(monday.Add(-time.Hour), entity.ObjectTask, 1), event(monday, entity.ObjectCIRun, 2),
		event(cut, entity.ObjectCIAttempt, 3), event(cut.Add(time.Second), entity.ObjectCIRun, 4),
	}}
	page.Items[1].Kind = "pipeline_finished"
	failed := "failed"
	page.Items[1].After = &failed
	page.Items[2].Kind = "attempt_finished"
	page.Items[2].After = &failed
	page.Items = append(page.Items, event(monday.Add(-time.Hour), entity.ObjectTask, 1), event(monday, entity.ObjectTask, 1))
	summarizeActivity(&page, monday.AddDate(0, 0, -13), monday.AddDate(0, 0, 1), cut)
	require.Len(t, page.Activity, 3)
	require.Equal(t, 0, page.Activity[0].Tasks)
	require.Equal(t, 2, page.Activity[1].Tasks)
	require.Equal(t, 1, page.Activity[1].DistinctTasks)
	require.Equal(t, 1, page.Activity[2].DistinctTasks)
	require.Equal(t, 2, page.Activity[2].CI)
	require.Equal(t, entity.ID{2}, page.LatestPipeline.ID)
	require.Equal(t, entity.ID{2}, page.LatestFailedPipeline.ID)
	require.Equal(t, map[string]int{"failed": 1}, page.Activity[2].FinishedRuns)
}
