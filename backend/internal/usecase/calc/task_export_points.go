package calc

import (
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// ageExportPoints keeps the maximums and their intervals alongside the report percentiles.
func ageExportPoints(tls []*timeline, p period, windowFrom time.Time) []entity.Point {
	current, full, old := newTally(p), newTally(p), newTally(p)
	for _, tl := range tls {
		ep := tl.episodeAt(p.end)
		if ep == nil {
			continue
		}
		s := &tl.slice
		if !ep.startKnown || s.FirstStart == nil || s.Conflict || s.HistoryFrom != nil {
			current.miss(tl)
			full.miss(tl)
			continue
		}
		current.add(s.TaskID, 1, entity.RoleNumerator, num(secondsBetween(ep.start, p.end)), "")
		current.attachInterval(tl.sourceClock(ep.start), p.end)
		full.add(s.TaskID, 1, entity.RoleNumerator, num(secondsBetween(*s.FirstStart, p.end)), "")
		full.attachInterval(tl.sourceClock(*s.FirstStart), p.end)
		if ep.start.Before(windowFrom) {
			old.add(s.TaskID, 1, entity.RoleNumerator, num(1), "")
		}
	}
	return []entity.Point{maxAge(current), maxAge(full), countWithoutSampleFlag(old)}
}

func maxAge(t *tally) entity.Point {
	p := t.point()
	n := t.numerators + t.missing
	p.N = &n
	switch {
	case t.missing > 0:
		p.State, p.ReasonCode = entity.StateUnknown, t.reason
	case n == 0:
		p.State = entity.StateNotApplicable
	default:
		var largest float64
		for _, c := range t.contributions {
			largest = max(largest, valueOf(c.Value))
		}
		p.State, p.Value = entity.StateAssessed, num(largest)
	}
	return p
}

func countWithoutSampleFlag(t *tally) entity.Point {
	p := t.count()
	p.LowSample = false
	return p
}

// completedBlockedPoint uses the entire first cycle of tasks first completed in the point.
// The timeline already unions workflow status and flag into disjoint classes.
func completedBlockedPoint(tls []*timeline, p period) entity.Point {
	t := newTally(p)
	var blocked, elapsed float64
	n := 0
	for _, tl := range tls {
		s := &tl.slice
		if s.FirstCompletion == nil || !p.has(*s.FirstCompletion) || s.FirstStart == nil || s.Conflict || s.HistoryFrom != nil {
			continue
		}
		cycle := period{start: *s.FirstStart, end: *s.FirstCompletion}
		if cycle.end.Before(cycle.start) {
			continue
		}
		seconds, duration := addBlockedCycle(t, tl, cycle)
		blocked += seconds
		elapsed += duration
		n++
	}
	return blockedDuration(t, blocked, elapsed, n)
}

// openBlockedPoint measures only the current episode of tasks open at the end of the point.
func openBlockedPoint(tls []*timeline, p period) entity.Point {
	t := newTally(p)
	var blocked, elapsed float64
	n := 0
	for _, tl := range tls {
		ep := tl.episodeAt(p.end)
		if ep == nil || !ep.startKnown || tl.slice.HistoryFrom != nil || tl.slice.Conflict {
			continue
		}
		seconds, duration := addBlockedCycle(t, tl, period{start: ep.start, end: p.end})
		blocked += seconds
		elapsed += duration
		n++
	}
	return blockedDuration(t, blocked, elapsed, n)
}

func addBlockedCycle(t *tally, tl *timeline, cycle period) (blocked, elapsed float64) {
	elapsed = secondsBetween(cycle.start, cycle.end)
	t.add(tl.slice.TaskID, 1, entity.RoleDenominator, num(elapsed), "")
	itemNo := 1
	for _, iv := range tl.slice.Intervals {
		if iv.Class != entity.IntervalBlocked {
			continue
		}
		from, to := later(iv.From, cycle.start), iv.To
		if cycle.end.Before(to) {
			to = cycle.end
		}
		if !from.Before(to) {
			continue
		}
		duration := secondsBetween(from, to)
		blocked += duration
		itemNo++
		t.add(tl.slice.TaskID, itemNo, entity.RoleNumerator, num(duration), "")
		t.attachInterval(tl.sourceClock(from), to)
	}
	return blocked, elapsed
}

func secondsBetween(from, to time.Time) float64 {
	return float64(to.Sub(from) / time.Second)
}

func blockedDuration(t *tally, blocked, elapsed float64, n int) entity.Point {
	p := t.point()
	p.N, p.State = &n, entity.StateAssessed
	p.Value, p.Numerator = num(blocked), num(blocked)
	if elapsed > 0 {
		p.Denominator = num(elapsed)
	}
	return p
}

// historyVariance is the project's task-level history integrity check. Connection
// reconciliation counts are published in the other T42 series.
func historyVariance(tls []*timeline, p period) entity.Point {
	t := newTally(p)
	for _, tl := range tls {
		s := &tl.slice
		if !s.Created.Before(p.end) {
			continue
		}
		t.add(s.TaskID, 2, entity.RoleDenominator, num(1), "")
		if s.Conflict {
			t.add(s.TaskID, 1, entity.RoleNumerator, num(1), entity.ReasonEventOrderConflict)
		}
	}
	return historyVariancePoint(t, len(t.contributions)-t.numerators)
}

func historyVariancePoint(t *tally, tasks int) entity.Point {
	p := t.point()
	differing := float64(t.numerators)
	p.N, p.State = &tasks, entity.StateAssessed
	p.Value, p.Numerator = num(differing), num(differing)
	if tasks > 0 {
		p.Denominator = num(float64(tasks))
	}
	return p
}

func deliveryLagPoint(tls []*timeline, p period, window period) entity.Point {
	t := newTally(p)
	var sample []float64
	for _, tl := range tls {
		for i := range tl.sourceEvents {
			event := &tl.sourceEvents[i]
			if event.ObservedAt.IsZero() || !window.has(event.EventTime) {
				continue
			}
			lag := max(secondsBetween(event.EventTime, event.ObservedAt), 0)
			sample = append(sample, lag)
			t.add(tl.slice.TaskID, i+1, entity.RoleNumerator, num(lag), "")
		}
	}
	return lagP95(t, sample)
}

func lagP95(t *tally, sample []float64) entity.Point {
	slices.Sort(sample)
	p := t.point()
	n := len(sample)
	p.N, p.State, p.LowSample = &n, entity.StateNotApplicable, n < _lowSample
	if n > 0 {
		p.State, p.Value = entity.StateAssessed, num(percentile(sample, 95))
	}
	return p
}

// sourceClock restores the offset preserved by normalize for a transition.
func (tl *timeline) sourceClock(at time.Time) time.Time {
	if offset := tl.sourceOffset(at); offset != 0 {
		return at.In(time.FixedZone("", offset))
	}
	return at
}

func (tl *timeline) sourceOffset(at time.Time) int {
	for i := range tl.sourceEvents {
		event := &tl.sourceEvents[i]
		if event.EventTime.Equal(at) {
			return event.EventOffsetS
		}
	}
	return 0
}
