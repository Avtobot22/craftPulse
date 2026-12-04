package calc

import (
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_reasonGatePolicy      = "acceptance_gate_policy_missing"
	_reasonTeamHistory     = "team_history_policy_missing"
	_reasonTransferWaiting = "transfer_progress_not_observed"
	_reworkEpisodes        = "episodes"
	_elapsedSeconds        = "elapsed_seconds"
)

var _flowExpansionDefinitions = []Definition{
	{
		ID: "T16", Version: 1, Name: "Elapsed time by workflow state", Unit: UnitSeconds, CatalogRef: _tasksCatalog + "t16",
		Formula:    "sum of non-overlapping work intervals clipped to the period, by configured active, wait and blocked class",
		Estimators: []string{string(entity.IntervalActive), string(entity.IntervalWait), string(entity.IntervalBlocked)}, Inputs: _flowInputs, Roles: _completeRoles,
	},
	{
		ID: "T17", Version: 1, Name: "Share of cycle in active states", Unit: UnitRatio, CatalogRef: _tasksCatalog + "t17",
		Formula: "sum of active-state seconds divided by total first-cycle seconds of tasks first accepted in the period with fully covered cycles",
		Inputs:  _flowInputs, Roles: []string{"numerator", "denominator", "missing", "excluded"},
	},
	{
		ID: "T24", Version: 1, Name: "Returns from acceptance", Unit: UnitRatio, CatalogRef: _tasksCatalog + "t24",
		Formula: "unique tasks returning from a designated acceptance status to an explicitly lower-ranked work or intake status, over unique tasks observed in configured gates during the period",
		Inputs:  _flowInputs, Roles: []string{"numerator", "denominator", "missing"},
	},
	{
		ID: "T34", Version: 1, Name: "Time from team transfer to progress", Unit: UnitSeconds, CatalogRef: _tasksCatalog + "t34",
		Formula:    "elapsed seconds from confirmed ownership transfers inside work to the first later forward-ranked status transition or accepted completion, excluding observations still waiting at period end",
		Estimators: []string{EstimatorP50, EstimatorP85}, Inputs: _flowInputs, Roles: []string{"numerator", "missing", "excluded"},
	},
	{
		ID: "T36", Version: 1, Name: "Rework after accepted completion", Unit: UnitCount, CatalogRef: _tasksCatalog + "t36",
		Formula:    "one episode per renewed start after accepted completion; count and elapsed seconds through its end or the point cutoff, assigned to the start period",
		Estimators: []string{_reworkEpisodes, _elapsedSeconds}, Inputs: _flowInputs, Roles: _completeRoles,
	},
	{
		ID: "A25", Version: 1, Name: "Task ownership transfers", Unit: UnitCount, CatalogRef: _activityCatalog + "a25",
		Formula:    "bona fide team-to-team changes of a task owner inside a work episode; separate count and observed dwell, as recorded by the history of the mapped team field",
		Estimators: []string{_reworkEpisodes, _elapsedSeconds}, Inputs: _flowInputs, Roles: _completeRoles,
	},
}

func stateTimes(tls []*timeline, p period, x *pointContext) []entity.Point {
	classes := []entity.IntervalClass{entity.IntervalActive, entity.IntervalWait, entity.IntervalBlocked}
	out := make([]entity.Point, len(classes))
	for i, class := range classes {
		t := newTally(p)
		for _, tl := range tls {
			if !tl.slice.Created.Before(p.end) {
				continue
			}
			if !tl.historyCovers(p) || x.incomplete[tl.area] || tl.unmappedDuring(p) {
				t.miss(tl)
				continue
			}
			item := 1
			for _, iv := range tl.slice.Intervals {
				from, to := later(iv.From, p.start), earlier(iv.To, p.end)
				if iv.Class != class || !from.Before(to) {
					continue
				}
				t.add(tl.slice.TaskID, item, entity.RoleNumerator, num(to.Sub(from).Seconds()), string(class))
				t.attachInterval(tl.sourceClock(from), to)
				item++
			}
		}
		out[i] = sumEpisodes(t.point())
	}
	return out
}

func (tl *timeline) unmappedDuring(p period) bool {
	for i, state := range tl.backlogStates {
		if !state.at.Before(p.end) {
			break
		}
		if state.outcome == outcomeUnknown && (i+1 == len(tl.backlogStates) || tl.backlogStates[i+1].at.After(p.start)) {
			return true
		}
	}
	return false
}

func activeShare(tls []*timeline, p period, x *pointContext) []entity.Point {
	t := newTally(p)
	var active, elapsed float64
	n := 0
	for _, tl := range tls {
		s := &tl.slice
		switch tl.firstCompletionIn(p) {
		case memberUnknown:
			t.miss(tl)
		case memberIn:
			if s.HistoryFrom != nil || x.incomplete[tl.area] {
				t.miss(tl)
				continue
			}
			if s.FirstStart == nil || !s.FirstStart.Before(*s.FirstCompletion) {
				t.add(s.TaskID, 1, entity.RoleExcluded, nil, entity.ReasonNoStart)
				continue
			}
			cycle := period{start: *s.FirstStart, end: *s.FirstCompletion}
			if tl.unmappedDuring(cycle) {
				t.miss(tl)
				continue
			}
			total := cycle.end.Sub(cycle.start).Seconds()
			var duration float64
			for _, iv := range s.Intervals {
				if iv.Class == entity.IntervalActive {
					duration += overlap(iv.From, iv.To, cycle)
				}
			}
			n++
			active, elapsed = active+duration, elapsed+total
			t.add(s.TaskID, 1, entity.RoleDenominator, num(total), "")
			t.attachInterval(tl.sourceClock(cycle.start), cycle.end)
			t.add(s.TaskID, 2, entity.RoleNumerator, num(duration), string(entity.IntervalActive))
		case memberOut:
		}
	}
	return []entity.Point{t.ratio(active, elapsed, n, true)}
}

func acceptanceReturns(tls []*timeline, p period, x *pointContext) []entity.Point {
	if !x.gatePolicy {
		return unavailablePoints(p, 1, _reasonGatePolicy)
	}
	t := newTally(p)
	var returns, gated int
	for _, tl := range tls {
		if len(tl.rules.gates) == 0 || !tl.slice.Created.Before(p.end) {
			continue
		}
		if !tl.historyCovers(p) || x.incomplete[tl.area] {
			t.miss(tl)
			continue
		}
		var hasGate, returned, unknown bool
		var returnAt, gateAt time.Time
		for i, prev := range tl.entries {
			if !prev.at.Before(p.end) || !tl.rules.gates[prev.native] {
				continue
			}
			if i+1 == len(tl.entries) || !tl.entries[i+1].at.Before(p.start) {
				hasGate = true
			}
			if i+1 == len(tl.entries) || !p.has(tl.entries[i+1].at) {
				continue
			}
			next := tl.entries[i+1]
			switch tl.rules.status[next.native] {
			case entity.MeaningDone, entity.MeaningCancelled, entity.MeaningDuplicate:
				continue
			}
			fromRank, fromOK := tl.rules.statusRank[prev.native]
			toRank, toOK := tl.rules.statusRank[next.native]
			if !fromOK || !toOK || !next.mapped || tl.rules.status[next.native] == entity.MeaningIgnored {
				unknown = true
				continue
			}
			if toRank < fromRank && !returned {
				returned, gateAt, returnAt = true, prev.at, next.at
			}
		}
		if unknown && !returned {
			t.add(tl.slice.TaskID, 1, entity.RoleMissing, nil, _reasonGatePolicy)
			continue
		}
		if hasGate {
			gated++
			t.add(tl.slice.TaskID, 1, entity.RoleDenominator, num(1), "")
		}
		if returned {
			returns++
			t.add(tl.slice.TaskID, 2, entity.RoleNumerator, num(1), "acceptance_return")
			t.attachInterval(tl.sourceClock(gateAt), returnAt)
		}
	}
	return []entity.Point{t.ratio(float64(returns), float64(gated), gated, true)}
}

func reworkPoints(tls []*timeline, p period, x *pointContext) []entity.Point {
	count, elapsed := newTally(p), newTally(p)
	for _, tl := range tls {
		if !tl.slice.Created.Before(p.end) {
			continue
		}
		if !tl.historyCovers(p) || x.incomplete[tl.area] || tl.slice.HistoryFrom != nil && !tl.preCompletion {
			count.miss(tl)
			elapsed.miss(tl)
			continue
		}
		item := 1
		for _, ep := range tl.episodes {
			if !ep.startKnown || !p.has(ep.start) || !tl.preCompletion && (len(tl.completions) == 0 || !tl.completions[0].Before(ep.start)) {
				continue
			}
			end := p.end
			if ep.end != nil {
				end = earlier(end, *ep.end)
			}
			addEpisode(count, elapsed, tl, item, ep.start, end, "rework_episode")
			item++
		}
	}
	return []entity.Point{sumEpisodes(count.point()), sumEpisodes(elapsed.point())}
}

func handoffPoints(tls []*timeline, p period, x *pointContext, dwell bool) []entity.Point {
	if !x.teamPolicy {
		return unavailablePoints(p, 2, _reasonTeamHistory)
	}
	count, elapsed := newTally(p), newTally(p)
	var sample []float64
	for _, tl := range tls {
		if tl.rules.teamField == "" || len(tl.rules.teams) == 0 || !tl.slice.Created.Before(p.end) {
			continue
		}
		if !tl.historyCovers(p) || x.incomplete[tl.area] {
			count.miss(tl)
			elapsed.miss(tl)
			continue
		}
		item := 1
		for i, transfer := range tl.transfers {
			if !p.has(transfer.at) {
				continue
			}
			if !transfer.known {
				count.add(tl.slice.TaskID, item, entity.RoleMissing, nil, _reasonTeamHistory)
				elapsed.add(tl.slice.TaskID, item, entity.RoleMissing, nil, _reasonTeamHistory)
				item++
				continue
			}
			cutoff := p.end
			if i+1 < len(tl.transfers) {
				cutoff = earlier(cutoff, tl.transfers[i+1].at)
			}
			if ep := tl.episodeAt(transfer.at); ep != nil && ep.end != nil {
				cutoff = earlier(cutoff, *ep.end)
			}
			end, observed := tl.transferProgress(transfer.at, cutoff)
			if dwell {
				reason := "team_transfer"
				if !observed {
					reason = _reasonTransferWaiting
				}
				addEpisode(count, elapsed, tl, item, transfer.at, end, reason)
			} else if !observed {
				elapsed.add(tl.slice.TaskID, item, entity.RoleExcluded, nil, _reasonTransferWaiting)
				elapsed.attachInterval(tl.sourceClock(transfer.at), end)
			} else {
				seconds := end.Sub(transfer.at).Seconds()
				sample = append(sample, seconds)
				elapsed.add(tl.slice.TaskID, item, entity.RoleNumerator, num(seconds), "transfer_progress")
				elapsed.attachInterval(tl.sourceClock(transfer.at), end)
			}
			item++
		}
	}
	if dwell {
		return []entity.Point{sumEpisodes(count.point()), sumEpisodes(elapsed.point())}
	}
	return elapsed.distribution(sample, definition("T34").Estimators)
}

func (tl *timeline) transferProgress(start, cutoff time.Time) (time.Time, bool) {
	for i := 1; i < len(tl.entries); i++ {
		prev, next := tl.entries[i-1], tl.entries[i]
		if !next.at.After(start) || next.at.After(cutoff) {
			continue
		}
		lo, hasLo := tl.rules.statusRank[prev.native]
		hi, hasHi := tl.rules.statusRank[next.native]
		if hasLo && hasHi && hi > lo && tl.rules.status[next.native] != entity.MeaningCancelled &&
			tl.rules.status[next.native] != entity.MeaningDuplicate {
			cutoff = next.at
			return cutoff, true
		}
	}
	for _, completed := range tl.completions {
		if completed.After(start) && !completed.After(cutoff) {
			return completed, true
		}
	}
	return cutoff, false
}

func earlier(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

func addEpisode(count, elapsed *tally, tl *timeline, item int, from, to time.Time, reason string) {
	count.add(tl.slice.TaskID, item, entity.RoleNumerator, num(1), reason)
	count.attachInterval(tl.sourceClock(from), to)
	elapsed.add(tl.slice.TaskID, item, entity.RoleNumerator, num(to.Sub(from).Seconds()), reason)
	elapsed.attachInterval(tl.sourceClock(from), to)
}

func sumEpisodes(pt entity.Point) entity.Point {
	seen := map[entity.ID]bool{}
	var sum float64
	for _, c := range pt.Contributions {
		if c.Role == entity.RoleNumerator {
			seen[c.ObjectID] = true
			sum += valueOf(c.Value)
		}
	}
	n := len(seen)
	pt.N, pt.Numerator = &n, num(sum)
	if pt.MissingCount > 0 {
		pt.State, pt.ReasonCode = entity.StateBounded, entity.ReasonHistoryIncomplete
		pt.Bound = &entity.Bound{Kind: entity.BoundLower, Value: sum}
	} else {
		pt.State, pt.Value = entity.StateAssessed, num(sum)
	}
	return pt
}

func unavailablePoints(p period, count int, reason string) []entity.Point {
	out := make([]entity.Point, count)
	for i := range out {
		out[i] = entity.Point{Start: p.start, End: p.end, State: entity.StateNotEvaluated, ReasonCode: reason}
	}
	return out
}
