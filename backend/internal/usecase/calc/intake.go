package calc

import (
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Record transitions that affect intake membership. An unknown earlier status can hide a first start.
type backlogState struct {
	at        time.Time
	outcome   outcome
	uncertain bool
}

func (tl *timeline) noteBacklog(at time.Time, state outcome) {
	// An explicit first assignment from an empty status is different from
	// an unmapped status. Membership before assignment is still unknown,
	// but no earlier assigned status can hide a start in a full history.
	empty := tl.values[_fieldStatus] == ""
	uncertain := state == outcomeUnknown && !empty || tl.slice.HistoryFrom != nil
	if n := len(tl.backlogStates); n > 0 {
		last := tl.backlogStates[n-1]
		uncertain = uncertain || last.uncertain || state == outcomeUnknown && last.outcome != outcomeUnknown
		if last.outcome == state && last.uncertain == uncertain {
			return
		}
	}
	tl.backlogStates = append(tl.backlogStates, backlogState{at, state, uncertain})
}

func (tl *timeline) backlogAt(at time.Time) membership {
	if tl.slice.Created.After(at) {
		return memberOut
	}
	if !tl.knownAt(at) {
		return memberUnknown
	}
	if start := tl.slice.FirstStart; start != nil && !start.After(at) {
		return memberOut
	}
	for i := len(tl.backlogStates) - 1; i >= 0; i-- {
		state := tl.backlogStates[i]
		if state.at.After(at) {
			continue
		}
		switch state.outcome {
		case outcomeUnknown:
			return memberUnknown
		case outcomeIntake:
			if state.uncertain {
				return memberUnknown
			}
			return memberIn
		default:
			return memberOut
		}
	}
	return memberUnknown
}

func createdTasks(tls []*timeline, p period) []entity.Point {
	t := newTally(p)
	for _, tl := range tls {
		if p.has(tl.slice.Created) {
			t.add(tl.slice.TaskID, 1, entity.RoleNumerator, num(1), "")
		}
	}
	return []entity.Point{t.count()}
}

func backlogValues(tls []*timeline, p period, ages bool) (t *tally, sample []float64) {
	t = newTally(p)
	for _, tl := range tls {
		switch tl.backlogAt(p.end) {
		case memberIn:
			age := p.end.Sub(tl.slice.Created).Seconds()
			if ages {
				sample = append(sample, age)
				t.add(tl.slice.TaskID, 1, entity.RoleNumerator, num(age), "")
				t.attachInterval(tl.slice.Created, p.end)
			} else {
				t.add(tl.slice.TaskID, 1, entity.RoleNumerator, num(1), "")
			}
		case memberUnknown:
			t.miss(tl)
		case memberOut:
			continue
		}
	}
	return t, sample
}

func backlogCount(tls []*timeline, p period, x *pointContext) []entity.Point {
	t, _ := backlogValues(tls, p, false)
	pt := t.count()
	if len(x.collection) == 0 || len(x.incomplete) > 0 {
		pt = observedBacklog(t)
	}
	return []entity.Point{pt}
}

func observedBacklog(t *tally) entity.Point {
	pt := t.count()
	pt.State, pt.ReasonCode, pt.Value = entity.StateBounded, entity.ReasonCollectionPartial, nil
	pt.Numerator = num(float64(t.numerators))
	pt.Bound = &entity.Bound{Kind: entity.BoundLower, Value: *pt.Numerator}
	return pt
}

func backlogAge(tls []*timeline, p period, x *pointContext) []entity.Point {
	t, sample := backlogValues(tls, p, true)
	pts := t.distribution(sample, definition("T03").Estimators)
	if len(x.collection) == 0 || len(x.incomplete) > 0 {
		for i := range pts {
			pts[i] = observedAge(pts[i])
		}
	}
	return pts
}

func observedAge(pt entity.Point) entity.Point {
	pt.ReasonCode = entity.ReasonCollectionPartial
	if pt.Value == nil {
		pt.State = entity.StateUnknown
	} else {
		pt.State = entity.StateProvisional
	}
	return pt
}

func leadTimes(tls []*timeline, p period) []entity.Point {
	t := newTally(p)
	var sample []float64
	for _, tl := range tls {
		switch tl.firstCompletionIn(p) {
		case memberUnknown:
			t.miss(tl)
		case memberIn:
			end := tl.slice.FirstCompletion
			if end == nil || tl.slice.HistoryFrom != nil || end.Before(tl.slice.Created) {
				t.miss(tl)
				continue
			}
			d := end.Sub(tl.slice.Created).Seconds()
			sample = append(sample, d)
			t.add(tl.slice.TaskID, 1, entity.RoleNumerator, num(d), "")
			t.attachInterval(tl.slice.Created, *end)
		case memberOut:
			continue
		}
	}
	return t.distribution(sample, definition("T09").Estimators)
}
