package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func epicDate(month time.Month, day int) time.Time {
	return time.Date(2026, month, day, 0, 0, 0, 0, time.UTC)
}

func epicTestID(n byte) entity.ID { return entity.ID{15: n} }

func epicParent(n byte, at time.Time, before, after entity.EpicFlowMembership) entity.EpicFlowChange {
	return entity.EpicFlowChange{At: at, EventID: epicTestID(n), Parent: &entity.EpicFlowParentChange{Before: before, After: after}}
}

func epicStatus(n byte, at time.Time, before, after entity.EpicFlowCompletion) entity.EpicFlowChange {
	return entity.EpicFlowChange{At: at, EventID: epicTestID(n), Status: &entity.EpicFlowStatusChange{Before: before, After: after}}
}

func TestEpicFlowMembershipAndStatusUseHistoricalDates(t *testing.T) {
	t.Parallel()
	from, to := epicDate(time.January, 15), epicDate(time.April, 10)
	outside, inside := entity.EpicMembershipOutside, entity.EpicMembershipInside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	addedAt := epicDate(time.February, 1)
	removedAt := epicDate(time.March, 18)
	createdAt := epicDate(time.January, 20)
	a := entity.EpicFlowTaskFacts{
		Task:      entity.ObjectRef{ID: epicTestID(1), Kind: entity.ObjectTask, DisplayKey: new("PAY-1")},
		CreatedAt: epicDate(time.January, 25), HistoryFrom: &from, CurrentMembership: outside,
		Changes: []entity.EpicFlowChange{
			epicParent(11, removedAt, inside, outside),
			epicStatus(12, epicDate(time.February, 5), open, done),
			epicParent(13, addedAt, outside, inside),
			epicStatus(14, epicDate(time.February, 20), done, open),
			epicStatus(15, epicDate(time.March, 20), open, done),   // a different epic by then
			epicStatus(12, epicDate(time.February, 5), open, done), // repeated observed change
		},
	}
	b := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(2), Kind: entity.ObjectTask}, CreatedAt: createdAt, HistoryFrom: &from,
		CurrentMembership: inside, CurrentCompletion: done,
		Changes: []entity.EpicFlowChange{
			epicParent(21, createdAt, outside, inside),
			epicStatus(22, createdAt, entity.EpicCompletionUnknown, open),
			epicStatus(23, epicDate(time.March, 10), open, done),
			epicParent(24, to, inside, outside), // the next period owns this event
		},
	}
	out := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: []entity.EpicFlowTaskFacts{a, b, a}})
	require.Len(t, out.Periods, 4)
	assert.False(t, out.Partial)

	jan, feb, mar, apr := &out.Periods[0], &out.Periods[1], &out.Periods[2], &out.Periods[3]
	assert.Equal(t, from, jan.From)
	assert.Equal(t, addedAt, jan.To)
	assert.Equal(t, to, apr.To)
	assert.Equal(t, 1, jan.Created)
	assert.Zero(t, jan.Added)
	assert.Equal(t, new(1), jan.Scope)
	assert.Equal(t, new(0), jan.Done)
	assert.Equal(t, []entity.EpicFlowEvent{{Task: b.Task, At: createdAt, Kind: entity.EpicFlowCreated, EventID: epicTestID(21)}}, jan.Events)

	assert.Equal(t, addedAt, feb.From)
	assert.Zero(t, feb.Created)
	assert.Equal(t, 1, feb.Added)
	assert.Equal(t, 1, feb.Closed)
	assert.Equal(t, 1, feb.Reopened)
	assert.Equal(t, new(2), feb.Scope)
	assert.Equal(t, new(0), feb.Done)
	assert.Equal(t, new(0.0), feb.Progress)
	require.Len(t, feb.Events, 3)
	assert.Equal(t, entity.EpicFlowEvent{Task: a.Task, At: addedAt, Kind: entity.EpicFlowAdded, EventID: epicTestID(13)}, feb.Events[0])
	assert.Equal(t, entity.EpicFlowClosed, feb.Events[1].Kind)
	assert.Equal(t, entity.EpicFlowReopened, feb.Events[2].Kind)

	assert.Equal(t, 1, mar.Removed)
	assert.Equal(t, 1, mar.Closed)
	assert.Equal(t, new(1), mar.Scope)
	assert.Equal(t, new(1), mar.Done)
	assert.Equal(t, new(1.0), mar.Progress)
	require.Len(t, mar.Events, 2)
	assert.Equal(t, entity.EpicFlowEvent{Task: a.Task, At: removedAt, Kind: entity.EpicFlowRemoved, EventID: epicTestID(11)}, mar.Events[1])
	assert.Empty(t, apr.Events)
	assert.Equal(t, new(1), apr.Scope)
}

func TestEpicFlowSnapshotsAndPartialHistoryDoNotFillEarlierMonths(t *testing.T) {
	t.Parallel()
	from, to := epicDate(time.January, 1), epicDate(time.April, 15)
	inside, outside := entity.EpicMembershipInside, entity.EpicMembershipOutside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	current := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(1)}, CreatedAt: epicDate(time.January, 10), HistoryFrom: &from,
		CurrentMembership: inside, CurrentCompletion: done,
	}
	former := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(2)}, CreatedAt: epicDate(time.January, 10), CurrentMembership: outside,
		Changes: []entity.EpicFlowChange{
			epicParent(22, epicDate(time.February, 4), outside, inside),
			epicStatus(23, epicDate(time.February, 5), open, done),
			epicParent(24, epicDate(time.March, 5), inside, outside),
		},
	}
	out := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: []entity.EpicFlowTaskFacts{current, former}})
	require.Len(t, out.Periods, 4)
	assert.True(t, out.Partial)
	for i := range out.Periods[:3] {
		period := &out.Periods[i]
		assert.True(t, period.Partial)
		assert.Nil(t, period.Scope)
		assert.Nil(t, period.Done)
		assert.Nil(t, period.Progress)
		assert.Zero(t, period.Created)
		assert.Zero(t, period.Closed)
	}
	assert.Equal(t, 1, out.Periods[1].Added)
	assert.Equal(t, 1, out.Periods[2].Removed)
	assert.Empty(t, out.Periods[3].Events)
	assert.Equal(t, new(1), out.Periods[3].Scope)
	assert.Equal(t, new(1.0), out.Periods[3].Progress)
}

func TestEpicFlowEmptyUnknownAndClippedUTCPeriods(t *testing.T) {
	t.Parallel()
	zone := time.FixedZone("test", 3*60*60)
	from := time.Date(2025, time.December, 9, 2, 0, 0, 0, zone)
	to := from.AddDate(1, 0, 0)
	empty := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true})
	require.Len(t, empty.Periods, 13)
	assert.Equal(t, from.UTC(), empty.Periods[0].From)
	assert.Equal(t, epicDate(time.January, 1), empty.Periods[0].To)
	assert.Equal(t, to.UTC(), empty.Periods[12].To)
	assert.False(t, empty.Partial)
	for i := range empty.Periods {
		assert.Equal(t, new(0), empty.Periods[i].Scope)
		assert.Equal(t, new(0), empty.Periods[i].Done)
		assert.Nil(t, empty.Periods[i].Progress)
		assert.Equal(t, new([]entity.EpicFlowSnapshotMember{}), empty.Periods[i].SnapshotMembers)
	}
	partial := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to})
	assert.True(t, partial.Partial)
	for i := range partial.Periods {
		assert.True(t, partial.Periods[i].Partial)
		assert.Nil(t, partial.Periods[i].Scope)
		assert.Nil(t, partial.Periods[i].Done)
		assert.Nil(t, partial.Periods[i].Progress)
		assert.Nil(t, partial.Periods[i].SnapshotMembers)
	}
}

func TestEpicFlowSameTimeTransitionsAndUnmappedStatusesRemainPartial(t *testing.T) {
	t.Parallel()
	from, to := epicDate(time.February, 1), epicDate(time.February, 20)
	inside, outside := entity.EpicMembershipInside, entity.EpicMembershipOutside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	join := epicDate(time.February, 10)
	task := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(1)}, HistoryFrom: &from, CurrentMembership: inside,
		Changes: []entity.EpicFlowChange{
			epicParent(11, join, outside, inside),
			epicStatus(12, join, open, done),
			epicStatus(13, epicDate(time.February, 15), done, entity.EpicCompletionUnknown),
		},
	}
	out := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: []entity.EpicFlowTaskFacts{task}})
	require.Len(t, out.Periods, 1)
	p := &out.Periods[0]
	assert.True(t, p.Partial)
	assert.Equal(t, 1, p.Added)
	assert.Zero(t, p.Closed)
	assert.Zero(t, p.Reopened)
	assert.Equal(t, new(1), p.Scope)
	assert.Nil(t, p.Done)
	assert.Nil(t, p.Progress)
	assert.Nil(t, p.SnapshotMembers)
	require.Len(t, p.Events, 1)
}

func TestEpicFlowCreationCanBeAnchoredByContinuousParentHistory(t *testing.T) {
	t.Parallel()
	from, to := epicDate(time.March, 1), epicDate(time.March, 20)
	created, removed := epicDate(time.March, 2), epicDate(time.March, 10)
	task := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(1)}, CreatedAt: created,
		HistoryFrom: &from, CurrentMembership: entity.EpicMembershipOutside,
		Changes: []entity.EpicFlowChange{epicParent(11, removed, entity.EpicMembershipInside, entity.EpicMembershipOutside)},
	}
	input := entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: []entity.EpicFlowTaskFacts{task}}
	out := summarizeEpicFlow(input)
	require.Len(t, out.Periods, 1)
	assert.Equal(t, 1, out.Periods[0].Created)
	assert.Equal(t, 1, out.Periods[0].Removed)
	assert.Equal(t, new(0), out.Periods[0].Scope)
	require.Len(t, out.Periods[0].Events, 2)
	assert.Equal(t, entity.EpicFlowEvent{Task: task.Task, At: created, Kind: entity.EpicFlowCreated, EventID: epicTestID(11)}, out.Periods[0].Events[0])

	input.Tasks[0].HistoryFrom = new(epicDate(time.March, 5))
	out = summarizeEpicFlow(input)
	assert.True(t, out.Partial)
	assert.Zero(t, out.Periods[0].Created)
	assert.Equal(t, 1, out.Periods[0].Removed)
}

func TestEpicFlowWeeklyProgressAndSnapshotMembers(t *testing.T) {
	t.Parallel()
	from := epicDate(time.March, 4)
	to := from.AddDate(1, 0, 0)
	tasks := epicSpringTasks(from)
	out := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: tasks})
	require.Len(t, out.Weeks, 53)
	assert.Equal(t, from, out.Weeks[0].From)
	assert.Equal(t, epicDate(time.March, 9), out.Weeks[0].To)
	assert.Equal(t, to, out.Weeks[52].To)
	assert.False(t, out.Partial)

	check := func(p *entity.EpicFlowPeriod, scope, complete int, progress float64) {
		t.Helper()
		require.NotNil(t, p)
		assert.Equal(t, new(scope), p.Scope)
		assert.Equal(t, new(complete), p.Done)
		assert.Equal(t, new(progress), p.Progress)
		require.NotNil(t, p.SnapshotMembers)
		require.Len(t, *p.SnapshotMembers, scope)
		for i, member := range *p.SnapshotMembers {
			assert.Equal(t, epicTestID(byte(i+1)), member.Task.ID)
			assert.Equal(t, i < complete, member.Done)
		}
	}
	first := epicPeriodAt(out.Weeks, epicDate(time.April, 6))
	check(first, 5, 3, 0.6)
	assert.Equal(t, 5, first.Created)
	assert.Equal(t, 3, first.Closed)
	second := epicPeriodAt(out.Weeks, epicDate(time.April, 13))
	check(second, 8, 4, 0.5)
	assert.Equal(t, 3, second.Added)
	assert.Equal(t, 1, second.Closed)
	april := epicPeriodAt(out.Periods, epicDate(time.April, 1))
	check(april, 8, 4, 0.5)
	assert.Equal(t, 5, april.Created)
	assert.Equal(t, 3, april.Added)
	assert.Equal(t, 4, april.Closed)
}

func epicSpringTasks(from time.Time) []entity.EpicFlowTaskFacts {
	inside, outside := entity.EpicMembershipInside, entity.EpicMembershipOutside
	open, done := entity.EpicCompletionOpen, entity.EpicCompletionDone
	tasks := make([]entity.EpicFlowTaskFacts, 0, 8)
	for n := byte(1); n <= 8; n++ {
		created, assigned := epicDate(time.April, 6), epicDate(time.April, 6)
		if n > 5 {
			created, assigned = epicDate(time.April, 2), epicDate(time.April, 14)
		}
		task := entity.EpicFlowTaskFacts{
			Task: entity.ObjectRef{ID: epicTestID(n), Kind: entity.ObjectTask}, CreatedAt: created,
			HistoryFrom: &from, CurrentMembership: inside, CurrentCompletion: open,
			Changes: []entity.EpicFlowChange{
				epicParent(10+n, assigned, outside, inside),
				epicStatus(20+n, created, entity.EpicCompletionUnknown, open),
			},
		}
		if n <= 4 {
			closed := epicDate(time.April, 9)
			if n == 4 {
				closed = epicDate(time.April, 17)
			}
			task.CurrentCompletion = done
			task.Changes = append(task.Changes, epicStatus(30+n, closed, open, done))
		}
		tasks = append(tasks, task)
	}
	return tasks
}

func TestEpicFlowArchiveBoundariesKeepCurrentSnapshotIndependent(t *testing.T) {
	t.Parallel()
	from := time.Date(2025, time.December, 1, 0, 0, 0, 0, time.UTC)
	archiveEnd := epicDate(time.December, 1)
	archive := &entity.Period{From: &from, To: &archiveEnd}
	tasks := epicSpringTasks(from)
	tasks[7].CurrentMembership = entity.EpicMembershipOutside
	in := entity.EpicFlowInput{From: from, To: epicDate(time.December, 10), Complete: true, Tasks: tasks, EvidencePeriod: archive}
	out := summarizeEpicFlow(in)
	require.Len(t, out.Periods, 13)
	assert.True(t, out.Partial)

	check := func(periods []entity.EpicFlowPeriod, day time.Time, scope, done int) {
		t.Helper()
		p := epicPeriodAt(periods, day)
		require.NotNil(t, p)
		assert.Equal(t, new(scope), p.Scope)
		assert.Equal(t, new(done), p.Done)
		assert.Equal(t, new(float64(done)/float64(scope)), p.Progress)
		require.NotNil(t, p.SnapshotMembers)
		assert.Len(t, *p.SnapshotMembers, scope)
	}
	check(out.Weeks, epicDate(time.April, 6), 5, 3)
	check(out.Weeks, epicDate(time.April, 13), 8, 4)
	check(out.Periods, epicDate(time.November, 15), 8, 4)
	gap := epicPeriodAt(out.Weeks, epicDate(time.December, 1))
	require.NotNil(t, gap)
	assert.Equal(t, epicDate(time.December, 7), gap.To)
	assert.True(t, gap.Partial)
	assert.Nil(t, gap.Scope)
	assert.Nil(t, gap.Done)
	assert.Nil(t, gap.Progress)
	assert.Nil(t, gap.SnapshotMembers)
	check(out.Weeks, epicDate(time.December, 7), 7, 4)
	check(out.Periods, epicDate(time.December, 7), 7, 4)
	assert.True(t, out.Weeks[len(out.Weeks)-1].Partial)
	assert.True(t, out.Periods[12].Partial)

	in.To = epicDate(time.December, 3)
	out = summarizeEpicFlow(in)
	check(out.Weeks, epicDate(time.December, 2), 7, 4)
	in.Tasks[0].CurrentCompletion = entity.EpicCompletionUnknown
	out = summarizeEpicFlow(in)
	fresh := &out.Periods[12]
	assert.Equal(t, new(7), fresh.Scope)
	assert.Nil(t, fresh.Done)
	assert.Nil(t, fresh.Progress)
}

func TestEpicFlowTaskArchiveCannotUseAnAnchorAcrossItsGap(t *testing.T) {
	t.Parallel()
	from, end, to := epicDate(time.November, 1), epicDate(time.December, 1), epicDate(time.December, 10)
	task := entity.EpicFlowTaskFacts{
		Task: entity.ObjectRef{ID: epicTestID(1)}, CreatedAt: from, HistoryFrom: &from,
		EvidencePeriod: &entity.Period{From: &from, To: &end}, CurrentMembership: entity.EpicMembershipOutside,
		Changes: []entity.EpicFlowChange{epicParent(11, epicDate(time.December, 2), entity.EpicMembershipInside, entity.EpicMembershipOutside)},
	}
	out := summarizeEpicFlow(entity.EpicFlowInput{From: from, To: to, Complete: true, Tasks: []entity.EpicFlowTaskFacts{task}})
	require.Len(t, out.Periods, 2)
	assert.Nil(t, out.Periods[0].Scope)
	assert.True(t, out.Periods[0].Partial)
	assert.Equal(t, 1, out.Periods[1].Removed)
	assert.Equal(t, new(0), out.Periods[1].Scope)
	assert.Nil(t, out.Periods[1].Progress)
}
