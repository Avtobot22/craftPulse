package view

import (
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestEpicWorkflowUsesResolutionAtTheSameSourceInstant(t *testing.T) {
	t.Parallel()
	instance := epicTestID(1)
	mapping := &entity.MappingVersion{Rules: []entity.MappingRule{
		{InstanceID: instance, Kind: entity.RuleStatus, NativeRef: "in-progress", Meaning: entity.MeaningActive},
		{InstanceID: instance, Kind: entity.RuleStatus, NativeRef: "closed", Meaning: entity.MeaningDone},
		{InstanceID: instance, Kind: entity.RuleResolution, NativeRef: "wont-do", Meaning: entity.MeaningCancelled},
		{InstanceID: instance, Kind: entity.RuleResolution, NativeRef: "fixed", Meaning: entity.MeaningAccepted},
	}}
	w := epicWorkflowFor(mapping, instance, nil)
	event := func(n byte, field, before, after string, at time.Time) entity.TaskEvent {
		return entity.TaskEvent{
			ID: epicTestID(n), EventKey: field, Kind: entity.TaskFieldChange, FieldNativeID: field,
			BeforeValue: &before, AfterValue: &after, EventTime: at,
		}
	}
	closeAt, correctAt, reopenAt := epicDate(time.January, 5), epicDate(time.January, 7), epicDate(time.January, 10)
	changes := w.changes(&entity.TaskVersion{}, []entity.TaskEvent{
		event(2, "status", "in-progress", "closed", closeAt), event(3, "resolution", "", "wont-do", closeAt),
		event(4, "resolution", "wont-do", "fixed", correctAt),
		event(5, "status", "closed", "in-progress", reopenAt), event(6, "resolution", "fixed", "", reopenAt),
	}, false)
	require.Len(t, changes, 3)
	assert.Equal(t, entity.EpicFlowStatusChange{Before: entity.EpicCompletionOpen, After: entity.EpicCompletionTerminal}, *changes[0].Status)
	assert.Equal(t, entity.EpicFlowStatusChange{Before: entity.EpicCompletionTerminal, After: entity.EpicCompletionDone}, *changes[1].Status)
	assert.Equal(t, entity.EpicFlowStatusChange{Before: entity.EpicCompletionDone, After: entity.EpicCompletionOpen}, *changes[2].Status)
	assert.Equal(t, epicTestID(4), changes[1].EventID)
	assert.Equal(t, entity.EpicCompletionUnknown, w.completion(new("closed"), new("unmapped")))
	assert.Equal(t, entity.EpicCompletionDone, w.completion(new("closed"), new("")))
	from, born, cut := epicDate(time.January, 1), epicDate(time.January, 2), epicDate(time.March, 1)
	facts := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(7)}, CreatedAt: born, HistoryFrom: &from,
		CurrentMembership: entity.EpicMembershipInside, CurrentCompletion: entity.EpicCompletionOpen,
		Changes: append([]entity.EpicFlowChange{epicParent(8, born, entity.EpicMembershipOutside, entity.EpicMembershipInside)}, changes...),
	}
	flow := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: cut, Complete: true, Tasks: []entity.EpicFlowTaskFacts{facts}})
	jan := epicPeriodAt(flow.Periods, closeAt)
	require.NotNil(t, jan)
	assert.Equal(t, 1, jan.Closed)
	assert.Equal(t, 1, jan.Reopened)
	assert.Equal(t, new(1.0), jan.ReopenRate.Value)
	assert.True(t, slices.ContainsFunc(jan.Events, func(event entity.EpicFlowEvent) bool {
		return event.Kind == entity.EpicFlowClosed && event.At.Equal(correctAt) && event.EventID == epicTestID(4)
	}))
	between := epicDate(time.January, 6)
	facts.CurrentCompletion, facts.Changes = entity.EpicCompletionTerminal, facts.Changes[:2]
	terminal := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: between, Complete: true, Tasks: []entity.EpicFlowTaskFacts{facts}})
	require.Len(t, terminal.Periods, 1)
	assert.Equal(t, new(1), terminal.Periods[0].Scope)
	assert.Equal(t, new(0), terminal.Periods[0].Done)
	require.NotNil(t, terminal.Periods[0].SnapshotMembers)
	assert.Equal(t, []entity.EpicFlowSnapshotMember{{Task: facts.Task, TerminalWithoutDelivery: true}}, *terminal.Periods[0].SnapshotMembers)
}
