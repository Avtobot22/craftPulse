package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestEpicFlowReopenRateUsesFirstCompletionAndMatureUniqueTasks(t *testing.T) {
	t.Parallel()
	from, cut := epicDate(time.January, 1), epicDate(time.March, 25)
	created := epicDate(time.January, 2)
	inside, outside := entity.EpicMembershipInside, entity.EpicMembershipOutside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	makeTask := func(n byte, assigned, first time.Time) entity.EpicFlowTaskFacts {
		return entity.EpicFlowTaskFacts{
			Task: entity.ObjectRef{ID: epicTestID(n)}, CreatedAt: created, HistoryFrom: &from,
			CurrentMembership: inside, CurrentCompletion: done,
			Changes: []entity.EpicFlowChange{
				epicParent(10+n, assigned, outside, inside),
				epicStatus(20+n, created, entity.EpicCompletionUnknown, open),
				epicStatus(30+n, first, open, done),
			},
		}
	}
	moved := makeTask(1, created, epicDate(time.January, 5))
	moved.CurrentMembership, moved.CurrentCompletion = outside, open
	moved.Changes = append(moved.Changes,
		epicParent(41, epicDate(time.January, 7), inside, outside),
		epicStatus(42, epicDate(time.January, 8), done, open),
		epicStatus(43, epicDate(time.January, 9), open, done),
		epicStatus(44, epicDate(time.January, 10), done, open),
	)
	first := epicDate(time.January, 10)
	exactEnd := makeTask(2, created, first)
	exactEnd.CurrentCompletion = open
	exactEnd.Changes = append(exactEnd.Changes, epicStatus(51, first.AddDate(0, 0, 30), done, open))
	immature := makeTask(3, created, epicDate(time.March, 15))
	alreadyDone := makeTask(4, epicDate(time.January, 18), epicDate(time.January, 4))
	alreadyDone.Changes = append(alreadyDone.Changes,
		epicStatus(61, epicDate(time.February, 1), done, open),
		epicStatus(62, epicDate(time.February, 3), open, done),
	)
	out := summarizeEpicFlow(entity.EpicFlowInput{
		From: from, To: cut, Complete: true, Tasks: []entity.EpicFlowTaskFacts{moved, exactEnd, immature, alreadyDone},
	})
	require.Len(t, out.Periods, 3)
	jan, feb, mar := &out.Periods[0], &out.Periods[1], &out.Periods[2]
	assert.Equal(t, 2, jan.Closed)
	assert.Zero(t, jan.Reopened, "the cohort follows the moved task, while the epic's event series does not")
	assert.Equal(t, entity.EpicFlowReopenRate{FollowUpDays: 30, Numerator: 1, Denominator: 2, Value: new(0.5)}, jan.ReopenRate)
	assert.Zero(t, feb.Closed, "the second completion does not join any cohort")
	assert.Equal(t, 2, feb.Reopened)
	assert.Equal(t, entity.EpicFlowReopenRate{FollowUpDays: 30}, feb.ReopenRate)
	assert.Equal(t, 1, mar.Closed)
	assert.Equal(t, entity.EpicFlowReopenRate{FollowUpDays: 30, Immature: 1}, mar.ReopenRate)
	firstWeek := epicPeriodAt(out.Weeks, epicDate(time.January, 5))
	require.NotNil(t, firstWeek)
	assert.Equal(t, jan.ReopenRate, firstWeek.ReopenRate)
}

func TestEpicFlowReopenRateArchiveGapSuppressesAnIncompleteDenominator(t *testing.T) {
	t.Parallel()
	from, end, cut := epicDate(time.October, 1), epicDate(time.December, 1), epicDate(time.December, 31)
	archive := &entity.Period{From: &from, To: &end}
	created := epicDate(time.October, 10)
	inside, outside := entity.EpicMembershipInside, entity.EpicMembershipOutside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	makeTask := func(n byte, first time.Time, state entity.EpicFlowCompletion) entity.EpicFlowTaskFacts {
		return entity.EpicFlowTaskFacts{
			Task: entity.ObjectRef{ID: epicTestID(n)}, CreatedAt: created, HistoryFrom: &from,
			CurrentMembership: inside, CurrentCompletion: state,
			Changes: []entity.EpicFlowChange{
				epicParent(10+n, created, outside, inside),
				epicStatus(20+n, created, entity.EpicCompletionUnknown, open),
				epicStatus(30+n, first, open, done),
			},
		}
	}
	one := makeTask(1, epicDate(time.November, 1), open)
	one.Changes = append(one.Changes, epicStatus(41, epicDate(time.November, 5), done, open))
	two := makeTask(2, epicDate(time.November, 15), done)
	out := summarizeEpicFlow(entity.EpicFlowInput{
		From: from, To: cut, Complete: true, EvidencePeriod: archive, Tasks: []entity.EpicFlowTaskFacts{one, two},
	})
	p := epicPeriodAt(out.Periods, epicDate(time.November, 1))
	require.NotNil(t, p)
	assert.Equal(t, 2, p.Closed)
	assert.Equal(t, entity.EpicFlowReopenRate{
		FollowUpDays: 30, Numerator: 1, Denominator: 1, Incomplete: 1, Partial: true,
	}, p.ReopenRate)
	assert.Equal(t, new(0.5), p.Progress, "period-end readiness remains known")
}

func TestEpicFlowUnchangedHistoryAnchorsCreationOnlyThroughFreshSnapshot(t *testing.T) {
	t.Parallel()
	from, cut := epicDate(time.January, 1), epicDate(time.March, 20)
	created := epicDate(time.January, 4)
	task := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(1)}, CreatedAt: created, CreatedEventID: epicTestID(11),
		HistoryFrom: &from, CurrentMembership: entity.EpicMembershipInside, CurrentCompletion: entity.EpicCompletionOpen,
	}
	in := entity.EpicFlowInput{From: from, To: cut, Complete: true, Tasks: []entity.EpicFlowTaskFacts{task}}
	out := summarizeEpicFlow(in)
	require.Len(t, out.Periods, 3)
	assert.False(t, out.Partial)
	assert.Equal(t, 1, out.Periods[0].Created)
	assert.Equal(t, new(1), out.Periods[0].Scope)
	assert.Equal(t, new(0), out.Periods[0].Done)
	assert.Equal(t, []entity.EpicFlowEvent{{Task: task.Task, At: created, Kind: entity.EpicFlowCreated, EventID: epicTestID(11)}}, out.Periods[0].Events)
	assert.Equal(t, new(0.0), out.Periods[1].Progress)

	in.Tasks[0].EvidencePeriod = &entity.Period{From: &from, To: new(epicDate(time.January, 15))}
	out = summarizeEpicFlow(in)
	assert.True(t, out.Partial)
	assert.Zero(t, out.Periods[0].Created)
	assert.Empty(t, out.Periods[0].Events)
	assert.Nil(t, out.Periods[0].Scope)
	assert.Equal(t, new(1), out.Periods[2].Scope)
	assert.Equal(t, new(0), out.Periods[2].Done)

	in.Tasks[0].EvidencePeriod = nil
	in.Tasks[0].HistoryFrom = new(epicDate(time.January, 10))
	out = summarizeEpicFlow(in)
	assert.Zero(t, out.Periods[0].Created, "coverage begun after birth cannot establish parent at creation")
	assert.Equal(t, new(1), out.Periods[0].Scope)

	in.Tasks[0].CreatedAt = time.Time{}
	in.Tasks[0].HistoryFrom = &from
	out = summarizeEpicFlow(in)
	assert.Zero(t, out.Periods[0].Created)
	assert.Nil(t, out.Periods[0].Scope, "an undated birth cannot establish earlier membership")
	assert.Equal(t, new(1), out.Periods[2].Scope)
}
