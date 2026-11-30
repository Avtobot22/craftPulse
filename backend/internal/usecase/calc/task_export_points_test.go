package calc

import (
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestTaskValidationCompletedBlockedSeconds(t *testing.T) {
	completed := task("completed", d(0), _active, status(d(1), _blocked),
		change{at: d(2), field: _flagField, to: "yes"}, status(d(3), _active),
		change{at: d(4).Add(time.Second), field: _flagField, to: ""}, status(d(7), _done),
		status(d(8), _blocked), status(d(9), _done))
	unblocked := task("unblocked", d(4), _active, status(d(8), _done))
	open := task("open", d(4), _blocked)
	atBoundary := task("boundary", d(4), _blocked, status(d(10), _done))
	partial := task("partial", d(0), _active, status(d(8), _done)).knownFrom(d(5))
	in := input{mapping: m1(), location: time.UTC, validation: true, window: entity.Window{From: d(5), To: d(10), Step: entity.StepMonth}, asOf: d(10)}
	for _, spec := range []taskSpec{completed, unblocked, open, atBoundary, partial} {
		in.tasks = append(in.tasks, spec.input())
	}
	results := compute(in)
	duration := point(t, results, "T15", blockedCompleted)
	require.Equal(t, 3*_day+1, value(t, duration))
	require.Equal(t, duration.Value, duration.Numerator)
	require.Equal(t, 11*_day, *duration.Denominator)
	require.Equal(t, 2, *duration.N)
	require.Equal(t, UnitSeconds, results.Series[slices.IndexFunc(results.Series, func(s entity.Series) bool { return s.Estimator == blockedCompleted })].Unit)

	require.Len(t, duration.Contributions, 3)
	interval := measuredInterval(&entity.CohortRow{MetricID: "T15", Contribution: duration.Contributions[1]})
	require.NotNil(t, interval)
	assert.Equal(t, d(1), interval.From)
	assert.Equal(t, d(4).Add(time.Second), interval.To)
	sp := entity.SeriesPoint{MetricID: "T15", Estimator: blockedCompleted, Point: duration}
	got := regather(&sp, contributions(duration, idOf("unblocked")))
	require.Equal(t, 0.0, value(t, got))
	require.Equal(t, 4*_day, *got.Denominator)
	require.Equal(t, 1, *got.N)

	// Moving a block before the point must invalidate the saved part even though the completion stays fixed.
	hash := prepare(in).partHash(nil, entity.StepMonth, d(5), d(10))
	completed.changes[0].at = d(1).Add(time.Second)
	in.tasks[0] = completed.input()
	assert.NotEqual(t, hash, prepare(in).partHash(nil, entity.StepMonth, d(5), d(10)))
}

func TestTaskValidationOpenBlockedSeconds(t *testing.T) {
	reopened := task("reopened", d(0), _active, status(d(1), _blocked), status(d(2), _done),
		status(d(3), _active), status(d(4).Add(time.Second), _blocked), status(d(11), _active))
	in := input{
		mapping: m1(), location: time.UTC, validation: true, asOf: d(12),
		window: entity.Window{From: d(5), To: d(10), Step: entity.StepMonth},
		tasks: []taskInput{
			reopened.input(),
			task("completed-on-boundary", d(0), _active, status(d(10), _done)).input(),
			task("unblocked", d(9), _active).input(),
			task("partial", d(0), _active, status(d(7), _blocked)).knownFrom(d(6)).input(),
		},
	}

	duration := point(t, compute(in), "T15", blockedOpen)
	require.Equal(t, 6*_day-1, value(t, duration))
	require.Equal(t, duration.Value, duration.Numerator)
	require.Equal(t, 8*_day, *duration.Denominator)
	require.Equal(t, 2, *duration.N)
	require.Len(t, duration.Contributions, 3)
	interval := measuredInterval(&entity.CohortRow{MetricID: "T15", Contribution: duration.Contributions[1]})
	require.NotNil(t, interval)
	assert.Equal(t, d(4).Add(time.Second), interval.From)
	assert.Equal(t, d(10), interval.To)

	sp := entity.SeriesPoint{MetricID: "T15", Estimator: blockedOpen, Point: duration}
	filtered := regather(&sp, contributions(duration, idOf("reopened")))
	require.Equal(t, 6*_day-1, value(t, filtered))
	require.Equal(t, 7*_day, *filtered.Denominator)
	require.Equal(t, 1, *filtered.N)

	hash := prepare(in).partHash(nil, entity.StepMonth, d(5), d(10))
	index := slices.IndexFunc(in.tasks[0].events, func(event entity.TaskEvent) bool {
		return event.EventTime.Equal(d(4).Add(time.Second))
	})
	require.GreaterOrEqual(t, index, 0)
	in.tasks[0].events[index].EventTime = d(4).Add(2 * time.Second)
	assert.Equal(t, 6*_day-2, value(t, point(t, compute(in), "T15", blockedOpen)))
	assert.NotEqual(t, hash, prepare(in).partHash(nil, entity.StepMonth, d(5), d(10)))
}

func TestTaskValidationWindowAndWIPAge(t *testing.T) {
	in := input{
		mapping: m1(), location: time.UTC, validation: true, asOf: d(8),
		window: entity.Window{From: d(1), To: d(8), Step: entity.StepWeek},
		tasks:  []taskInput{task("old", d(0), _active).input(), task("new", d(2), _active).input()},
	}
	require.Equal(t, []period{{d(1), d(4)}, {d(4), d(8)}}, in.periods(), "Friday begins a partial ISO week")
	r := compute(in)
	age := firstPoint(t, r, "T14", ageMax)
	assert.Equal(t, 4*_day, value(t, age))
	assert.Equal(t, 2, *age.N)
	assert.Equal(t, 1.0, value(t, firstPoint(t, r, "T14", ageBeforeWindow)))
	require.Len(t, age.Contributions, 2)
	iv := measuredInterval(&entity.CohortRow{MetricID: "T14", Contribution: age.Contributions[0]})
	require.NotNil(t, iv)
	assert.Equal(t, d(0), iv.From)
	assert.Equal(t, d(4), iv.To)
	in.window = entity.Window{From: d(1), To: d(33), Step: entity.StepMonth}
	in.asOf = d(34)
	require.Equal(t, []period{{d(1), d(31)}, {d(31), d(33)}}, in.periods())
}

func TestTaskValidationFreshnessAndHistoryWithNoMapping(t *testing.T) {
	clean := task("clean", d(0), _intake, status(d(2), _active)).input()
	clean.events[0].ObservedAt = d(2).Add(17 * time.Second)
	bad := task("conflict", d(2), _intake, status(d(1), _active)).input()
	bad.events[0].ObservedAt = d(1).Add(31 * time.Second)
	success := d(9).Add(time.Second)
	in := input{
		location: time.UTC, validation: true, asOf: d(8), window: entity.Window{From: d(0), To: d(8), Step: entity.StepMonth},
		tasks: []taskInput{clean, bad}, collection: []entity.AreaCollection{{LastSuccessAt: &success}},
	}
	r := compute(in)
	p95 := point(t, r, "T40", freshnessLagP95)
	assert.Equal(t, 31.0, value(t, p95))
	assert.Equal(t, 2, *p95.N)
	assert.Equal(t, float64(success.Unix()), value(t, point(t, r, "T40", freshnessLastSuccess)))
	variance := point(t, r, "T42", differenceHistory)
	require.Equal(t, 1.0, value(t, variance))
	require.Equal(t, 2.0, *variance.Denominator)
	sp := entity.SeriesPoint{MetricID: "T42", Estimator: differenceHistory, Point: variance}
	filtered := regather(&sp, contributions(variance, clean.version.TaskID))
	require.Equal(t, 0.0, value(t, filtered))
	assert.Equal(t, 1.0, *filtered.Denominator)
	assert.Equal(t, entity.StateNotEvaluated, point(t, r, "T15", blockedCompleted).State)
}

func TestTaskValidationHistoryAndCoverageWithoutMapping(t *testing.T) {
	clean := task("clean", d(0), _intake, status(d(2), _active)).input()
	partial := task("partial", d(0), _active).knownFrom(d(3)).input()
	in := input{
		location: time.UTC, validation: true, asOf: d(9),
		window: entity.Window{From: d(0), To: d(8), Step: entity.StepMonth},
		tasks:  []taskInput{clean, partial},
	}
	r := compute(in)
	history := point(t, r, "T39", "")
	require.Equal(t, 0.5, value(t, history))
	require.Equal(t, 2.0, *history.Denominator)
	for _, c := range history.Contributions {
		iv := measuredInterval(&entity.CohortRow{MetricID: "T39", Contribution: c})
		if c.Role == entity.RoleNumerator {
			require.Equal(t, clean.version.TaskID, c.ObjectID)
			require.NotNil(t, iv)
			assert.Equal(t, d(0), iv.From)
			assert.Equal(t, in.asOf, iv.To)
		} else {
			assert.Nil(t, iv)
		}
	}
	for _, estimator := range []string{CoverageTasks, CoverageTransition} {
		coverage := point(t, r, "T41", estimator)
		require.Equal(t, 0.0, value(t, coverage))
		require.NotNil(t, coverage.Denominator)
		assert.Positive(t, *coverage.Denominator)
		sp := entity.SeriesPoint{MetricID: "T41", Estimator: estimator, Point: coverage}
		empty := regather(&sp, nil)
		assert.Equal(t, entity.StateNotApplicable, empty.State)
		assert.Nil(t, empty.Value)
		assert.Nil(t, empty.Denominator)
	}
	assert.Equal(t, r, compute(in))
}

func TestStateCohortKeepsEpisodeAndBlockedInterval(t *testing.T) {
	open := task("open", d(0), _active, status(d(1), _done), status(d(2), _active), status(d(3), _blocked)).input()
	open.events[len(open.events)-1].EventOffsetS = 5*60*60 + 30*60
	in := input{
		mapping: m1(), location: time.UTC, asOf: d(11),
		window: entity.Window{From: d(5), To: d(10), Step: entity.StepMonth},
		tasks:  []taskInput{open},
	}
	r := compute(in)
	for _, tc := range []struct {
		metric, estimator string
		item              int
		from              time.Time
		offset            string
	}{
		{"T12", "", 0, d(2), "+00:00"},
		{"T13", "", 0, d(2), "+00:00"},
		{"T13", "", 1, d(3), "+05:30"},
		{"T14", EstimatorP50, 0, d(2), "+00:00"},
		{"T14", EstimatorP50, 1, d(0), "+00:00"},
	} {
		p := point(t, r, tc.metric, tc.estimator)
		require.Greater(t, len(p.Contributions), tc.item, tc.metric)
		iv := measuredInterval(&entity.CohortRow{MetricID: tc.metric, Contribution: p.Contributions[tc.item]})
		require.NotNil(t, iv, tc.metric)
		assert.True(t, iv.From.Equal(tc.from), tc.metric)
		assert.Equal(t, tc.offset, iv.From.Format("-07:00"), tc.metric)
		assert.True(t, iv.To.Equal(in.window.To), tc.metric)
	}
	hash := prepare(in).partHash(nil, entity.StepMonth, in.window.From, in.window.To)
	in.tasks[0].events[len(open.events)-1].EventTime = d(4)
	assert.NotEqual(t, hash, prepare(in).partHash(nil, entity.StepMonth, in.window.From, in.window.To))
}

func TestCycleContributionPreservesFractionAndSourceOffset(t *testing.T) {
	start := d(1).Add(250 * time.Millisecond)
	finish := d(2).Add(500 * time.Millisecond)
	ti := task("complete", d(0), _intake, status(start, _active), status(finish, _done)).input()
	ti.events[0].EventOffsetS = 5*60*60 + 30*60
	in := input{
		mapping: m1(), location: time.UTC, asOf: d(3),
		window: entity.Window{From: d(0), To: d(3), Step: entity.StepMonth},
		tasks:  []taskInput{ti},
	}
	p := point(t, compute(in), "T08", EstimatorP50)
	require.Len(t, p.Contributions, 1)
	assert.InDelta(t, _day+0.25, value(t, p), time.Microsecond.Seconds())
	iv := measuredInterval(&entity.CohortRow{MetricID: "T08", Contribution: p.Contributions[0]})
	require.NotNil(t, iv)
	assert.Equal(t, "+05:30", iv.From.Format("-07:00"))
	assert.InDelta(t, value(t, p), iv.To.Sub(iv.From).Seconds(), time.Microsecond.Seconds())
}
