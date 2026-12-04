package calc

import (
	"cmp"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_reviewTargetMissing = "review_target_missing"
	_reviewWindowOpen    = "review_window_not_elapsed"
	_reviewActorUnknown  = "review_actor_unknown"
	_reviewTopOne        = "top_1"
	_reviewTopThree      = "top_3"
	_eventHead           = "head_pushed"
	_eventDraft          = "draft"
	_changesRequested    = "changes_requested"
)

var _reviewExpansionDefinitions = []Definition{
	{
		ID: "A08", Version: 1, Name: "First human review within team target", Unit: UnitRatio, CatalogRef: _activityCatalog + "a08",
		Formula: "ready cohort with a full observation window; a qualifying external human review within the configured calendar-hour target of the report revision, divided by observed eligible MRs",
		Inputs:  []string{InputDefinition, InputStructure, InputAccounts, InputTarget}, Roles: []string{"numerator", "denominator", "missing", "excluded"},
	},
	{
		ID: "A11", Version: 1, Name: "Completed review rounds", Unit: UnitCount, CatalogRef: _activityCatalog + "a11",
		Formula: "distinct episodes of external human changes requested, a changed diff head and subsequent external human review, assigned to the period of the latter review",
		Inputs:  _reviewInputs, Roles: _completeRoles,
	},
	{
		ID: "A13", Version: 1, Name: "Wait after requesting another review", Unit: UnitSeconds, CatalogRef: _activityCatalog + "a13",
		Formula:    "elapsed seconds from an explicit renewed request to the previous reviewer after a changed head to that reviewer's next review; open waits at cutoff are excluded from percentiles",
		Estimators: []string{EstimatorP50, EstimatorP85}, Inputs: _reviewInputs, Roles: []string{"numerator", "missing", "excluded"},
	},
	{
		ID: "A14", Version: 1, Name: "Wait for an author response to review", Unit: UnitSeconds, CatalogRef: _activityCatalog + "a14",
		Formula:    "elapsed seconds from a human changes request to the first later head push or explicit readiness/review request by the author; attributed to the action period",
		Estimators: []string{EstimatorP50, EstimatorP85}, Inputs: _reviewInputs, Roles: []string{"numerator", "missing", "excluded"},
	},
	{
		ID: "A15", Version: 1, Name: "Concentration of human review events", Unit: UnitRatio, CatalogRef: _activityCatalog + "a15",
		Formula:    "share of qualifying external human reviews in the period attributable to the highest one or three reviewer accounts (anonymous aggregates)",
		Estimators: []string{_reviewTopOne, _reviewTopThree}, Inputs: _reviewInputs, Roles: []string{"numerator", "missing"},
	},
}

// reviewOrder returns source time order with a deterministic tie breaker. The review episode still requires
// evidence at strictly increasing instants when the source provides no sequence across event collections.
func reviewOrder(events []entity.MREvent) []entity.MREvent {
	return slices.SortedFunc(slices.Values(events), func(a, b entity.MREvent) int {
		return cmp.Or(a.EventTime.Compare(b.EventTime), cmp.Compare(a.EventKey, b.EventKey))
	})
}

func (m *reviewMR) humanReview(e *entity.MREvent) (human, unknown bool) {
	if !responds(e.Kind, true) || e.ReviewState == "dismissed" {
		return false, false
	}
	if e.ActorAccountID == nil || m.version.AuthorAccountID == nil {
		return false, true
	}
	if *e.ActorAccountID == *m.version.AuthorAccountID {
		return false, false
	}
	kind := m.kinds[*e.ActorAccountID]
	return kind == entity.PersonHuman, kind == "" || kind == entity.PersonUnknown
}

func (m *reviewMR) endAt(at time.Time) time.Time {
	for _, end := range []*time.Time{m.version.ClosedAt, m.version.MergedAt} {
		if end != nil && !end.Before(m.version.OpenedAt) {
			at = earlier(at, *end)
		}
	}
	return at
}

// timelyReviewPoint uses the calendar clock of the first proven ready episode. An intervening draft or
// closure before the deadline censors the observation unless the first answer is already known.
func timelyReviewPoint(in *reviewInput, p period) []entity.Point {
	if in.targetSeconds <= 0 {
		return unavailablePoints(p, 1, _reviewTargetMissing)
	}
	t := mrTally(p)
	var passed, eligible int
	for i := range in.mrs {
		m := &in.mrs[i]
		ready, proxy := readyOf(&m.version, m.events)
		if !p.has(ready) {
			continue
		}
		id := m.version.MRID
		if !m.reviews || !m.complete || proxy || m.version.AuthorAccountID == nil {
			t.add(id, 1, entity.RoleMissing, nil, entity.ReasonHistoryIncomplete)
			continue
		}
		deadline := ready.Add(time.Duration(in.targetSeconds) * time.Second)
		if deadline.After(in.asOf) {
			t.add(id, 1, entity.RoleExcluded, nil, _reviewWindowOpen)
			continue
		}
		cutoff := m.endAt(deadline)
		var answer *entity.MREvent
		uncertain := false
		for j := range m.events {
			e := &m.events[j]
			if e.EventTime.Before(ready) || e.EventTime.After(cutoff) {
				continue
			}
			if e.Kind == _eventDraft && e.EventTime.After(ready) {
				cutoff = e.EventTime
				break
			}
			human, unknown := m.humanReview(e)
			uncertain = uncertain || unknown
			if human {
				answer = e
				break
			}
		}
		switch {
		case answer == nil && uncertain:
			t.add(id, 1, entity.RoleMissing, nil, _reviewActorUnknown)
		case answer == nil && cutoff.Before(deadline):
			t.add(id, 1, entity.RoleExcluded, nil, _reviewWindowOpen)
		default:
			eligible++
			t.add(id, 1, entity.RoleDenominator, num(1), "")
			t.attachInterval(ready, deadline)
			if answer != nil {
				passed++
				t.add(id, 2, entity.RoleNumerator, num(answer.EventTime.Sub(ready).Seconds()), "review_within_target")
				t.attachInterval(ready, answer.EventTime)
			}
		}
	}
	return []entity.Point{t.ratio(float64(passed), float64(eligible), eligible, true)}
}

func (in *reviewInput) digestTargetCohort(d *digest, m *reviewMR, from, to time.Time) {
	if in.targetSeconds <= 0 {
		return
	}
	ready, proxy := readyOf(&m.version, m.events)
	if !proxy && (period{start: from, end: to}).has(ready) {
		d.flag(!ready.Add(time.Duration(in.targetSeconds) * time.Second).After(in.asOf))
	}
}

type reviewCycle struct {
	change *entity.MREvent
	push   *entity.MREvent
	ask    *entity.MREvent
	answer *entity.MREvent
	again  *entity.MREvent
	action *entity.MREvent
}

func (m *reviewMR) cycles(at time.Time) (done []reviewCycle, active *reviewCycle, unknown bool) {
	cutoff := m.endAt(at)
	var current *reviewCycle
	for i := range m.events {
		e := &m.events[i]
		if e.EventTime.Before(m.version.OpenedAt) || e.EventTime.After(cutoff) {
			continue
		}
		human, uncertain := m.humanReview(e)
		unknown = unknown || uncertain
		if current != nil && e.EventTime.After(current.change.EventTime) {
			current.advance(m, e, human)
		}
		if !human || e.ReviewState != _changesRequested {
			continue
		}
		if current != nil && current.answer == nil {
			continue // Several decisions on the same diff are one round.
		}
		if current != nil {
			done = append(done, *current)
		}
		current = &reviewCycle{change: e}
	}
	return done, current, unknown
}

func (c *reviewCycle) advance(m *reviewMR, e *entity.MREvent, human bool) {
	author := e.ActorAccountID != nil && m.version.AuthorAccountID != nil && *e.ActorAccountID == *m.version.AuthorAccountID
	if c.action == nil && author && (e.Kind == _eventHead && e.HeadSHA != "" || e.Kind == _eventReady || e.Kind == _eventAssigned) {
		c.action = e
	}
	if e.Kind == _eventHead && e.HeadSHA != "" && e.HeadSHA != c.change.HeadSHA &&
		(c.push == nil || c.answer == nil && c.push.HeadSHA != e.HeadSHA) {
		c.push = e
		c.ask, c.again = nil, nil
	}
	if c.push == nil || !e.EventTime.After(c.push.EventTime) {
		return
	}
	reviewer := c.change.ActorAccountID
	if c.ask == nil && e.Kind == _eventAssigned && e.TargetAccountID != nil && reviewer != nil && *reviewer == *e.TargetAccountID {
		c.ask = e
	}
	if !human || e.HeadSHA != "" && e.HeadSHA != c.push.HeadSHA {
		return
	}
	if c.answer == nil {
		c.answer = e
	}
	if c.ask != nil && e.EventTime.After(c.ask.EventTime) && reviewer != nil && e.ActorAccountID != nil && *reviewer == *e.ActorAccountID && c.again == nil {
		c.again = e
	}
}

func reviewCyclePoint(in *reviewInput, p period, metric string) []entity.Point {
	t := mrTally(p)
	var sample []float64
	for i := range in.mrs {
		m := &in.mrs[i]
		id := m.version.MRID
		if !m.version.OpenedAt.Before(p.end) || m.endAt(p.end).Before(p.start) {
			continue
		}
		if !m.reviews || !m.complete || m.version.AuthorAccountID == nil {
			t.add(id, 1, entity.RoleMissing, nil, entity.ReasonHistoryIncomplete)
			continue
		}
		done, current, unknown := m.cycles(p.end)
		if unknown {
			t.add(id, 1, entity.RoleMissing, nil, _reviewActorUnknown)
			continue
		}
		if current != nil {
			done = append(done, *current)
		}
		item := 1
		for j := range done {
			c := &done[j]
			from, to := c.change, c.answer
			switch metric {
			case "A13":
				from, to = c.ask, c.again
			case "A14":
				to = c.action
			}
			if from == nil {
				continue
			}
			if to == nil && p.has(from.EventTime) {
				t.add(id, item, entity.RoleExcluded, nil, _reviewWindowOpen)
				item++
				continue
			}
			if to == nil || !p.has(to.EventTime) {
				continue
			}
			value := 1.0
			if metric != "A11" {
				value = to.EventTime.Sub(from.EventTime).Seconds()
				sample = append(sample, value)
			}
			t.add(id, item, entity.RoleNumerator, num(value), "")
			t.attachInterval(from.EventTime, to.EventTime)
			item++
		}
	}
	if metric == "A11" {
		return []entity.Point{sumEpisodes(t.point())}
	}
	return t.distribution(sample, definition(metric).Estimators)
}

func reviewConcentration(in *reviewInput, p period) []entity.Point {
	t := mrTally(p)
	for i := range in.mrs {
		m := &in.mrs[i]
		if !m.version.OpenedAt.Before(p.end) || m.endAt(p.end).Before(p.start) {
			continue
		}
		if !m.complete || !m.reviews || m.version.AuthorAccountID == nil {
			t.add(m.version.MRID, 1, entity.RoleMissing, nil, entity.ReasonHistoryIncomplete)
			continue
		}
		item := 1
		for j := range m.events {
			e := &m.events[j]
			if !p.has(e.EventTime) || e.EventTime.Before(m.version.OpenedAt) || e.EventTime.After(m.endAt(p.end)) {
				continue
			}
			human, unknown := m.humanReview(e)
			if unknown {
				t.add(m.version.MRID, item, entity.RoleMissing, nil, _reviewActorUnknown)
			} else if human {
				t.add(m.version.MRID, item, entity.RoleNumerator, num(1), "")
				t.contributions[len(t.contributions)-1].Evidence = encodeMetricEvidence(mrMetricEvidence{Reviewer: e.ActorAccountID})
			} else {
				continue
			}
			item++
		}
	}
	return []entity.Point{concentrationPoint(t, _reviewTopOne), concentrationPoint(t, _reviewTopThree)}
}

func concentrationPoint(t *tally, estimator string) entity.Point {
	byAccount := map[entity.ID]int{}
	var total int
	for _, c := range t.contributions {
		if c.Role != entity.RoleNumerator {
			continue
		}
		if reviewer := decodeMetricEvidence(c.Evidence).Reviewer; reviewer != nil {
			byAccount[*reviewer]++
			total++
		}
	}
	counts := make([]int, 0, len(byAccount))
	for _, count := range byAccount {
		counts = append(counts, count)
	}
	slices.Sort(counts)
	k := 1
	if estimator == _reviewTopThree {
		k = 3
	}
	var top int
	for _, count := range counts[len(counts)-min(k, len(counts)):] {
		top += count
	}
	return t.ratio(float64(top), float64(total), total, true)
}
