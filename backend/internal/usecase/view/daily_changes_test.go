package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestDailyChangesKeepLatestMaterialEventPerObject(t *testing.T) {
	now := time.Now()
	events := make([]entity.TaskHistoryEvent, 0)
	add := func(id byte, kind, after string, offset time.Duration) {
		e := entity.TaskHistoryEvent{Kind: kind, After: &after, EventTime: now.Add(offset), Object: entity.ObjectRef{ID: entity.ID{id}}}
		events = append(events, e)
	}
	add(1, "pipeline_finished", "failed", -time.Hour)
	add(1, "pipeline_finished", "success", -time.Minute)
	add(2, "reviewer_removed", "", -3*time.Hour)
	add(3, "link_change", "", -4*time.Hour)
	add(4, "comment", "", 0)
	add(5, "reopened", "", time.Hour)
	got := dailyChanges(events, now)
	require.Len(t, got, 3)
	require.Equal(t, "reviewer_removed", got[0].Kind)
	require.Equal(t, "link_change", got[1].Kind)
	require.Equal(t, "success", *got[2].After)
}
