package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestTaskAgeBandBoundaries(t *testing.T) {
	cases := []struct {
		seconds *int
		band    string
	}{
		{nil, entity.AgingUnknown},
		{new(-1), entity.AgingUnknown},
		{new(0), entity.AgeUnder7d},
		{new(7*_daySeconds - 1), entity.AgeUnder7d},
		{new(7 * _daySeconds), entity.AgeDays7To13},
		{new(14*_daySeconds - 1), entity.AgeDays7To13},
		{new(14 * _daySeconds), entity.AgeDays14To29},
		{new(30*_daySeconds - 1), entity.AgeDays14To29},
		{new(30 * _daySeconds), entity.AgeDays30Plus},
	}
	for _, tt := range cases {
		assert.Equal(t, tt.band, taskAgeBand(tt.seconds), "%v", tt.seconds)
	}
}

func TestTaskAgingUsesCurrentBlockAndSeparatesUnmapped(t *testing.T) {
	at := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	rows := []entity.TaskSummary{
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningActive, AgeSeconds: new(6 * _daySeconds), Blocked: []entity.TaskBlock{{From: at.Add(-time.Hour), To: &at}}}},
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningWait, AgeSeconds: new(8 * _daySeconds)}},
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningWait, AgeSeconds: new(18 * _daySeconds), Blocked: []entity.TaskBlock{{From: at.Add(-time.Hour)}}}},
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningBlocked}},
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningDone, AgeSeconds: new(30 * _daySeconds)}},
		{TaskWorkflow: entity.TaskWorkflow{Meaning: entity.MeaningIntake}},
		{StatusName: "Customer confirmation", TaskWorkflow: entity.TaskWorkflow{Meaning: "unknown"}},
	}
	summary := summarizeTaskAging(taskCut{asOf: at, seq: 42}, []entity.AreaCollection{{Completeness: "complete"}, {Completeness: "partial"}}, rows)
	assert.Equal(t, at, summary.AsOf)
	assert.EqualValues(t, 42, summary.Knowledge)
	assert.Equal(t, 4, summary.InProgress)
	assert.True(t, summary.IncompleteCollection)
	assert.Equal(t, []entity.TaskAgingStatusCount{{Name: "Customer confirmation", Count: 1}}, summary.UnmappedStatuses)
	require.Len(t, summary.Cells, 15)
	for _, cell := range summary.Cells {
		matched := 0
		for i := range rows {
			if matchesTaskAging(&rows[i], cell.Stage, cell.Band) {
				matched++
			}
		}
		assert.Equal(t, matched, cell.Count, "%s %s", cell.Stage, cell.Band)
	}
	assert.True(t, matchesTaskAging(&rows[2], entity.MeaningBlocked, entity.AgeDays14To29))
	assert.False(t, matchesTaskAging(&rows[0], entity.MeaningBlocked, ""))
	assert.True(t, matchesTaskAging(&rows[3], "", entity.AgingUnknown))
	assert.False(t, matchesTaskAging(&rows[6], "", entity.AgingUnknown))
	assert.True(t, matchesTaskAging(&rows[6], entity.AgingUnknown, ""))
	assert.False(t, summarizeTaskAging(taskCut{}, nil, nil).IncompleteCollection)
}
