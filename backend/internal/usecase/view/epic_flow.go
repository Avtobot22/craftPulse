package view

import (
	"bytes"
	"cmp"
	"slices"
	"sort"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// summarizeEpicFlow reads effective times inside [From, To). Historical state
// uses source changes, or an unbroken history reaching a verified snapshot.
func summarizeEpicFlow(in entity.EpicFlowInput) entity.EpicFlow {
	out := entity.EpicFlow{
		From: in.From.UTC(), To: in.To.UTC(), Partial: !in.Complete,
		Periods: []entity.EpicFlowPeriod{}, Weeks: []entity.EpicFlowPeriod{},
	}
	if in.From.IsZero() || !out.From.Before(out.To) {
		return out
	}
	evidence := epicIntersectEvidence(in.EvidencePeriod, nil)
	out.Periods = epicFlowPeriods(out.From, out.To, in.Complete, evidence, nextEpicMonth)
	out.Weeks = epicFlowPeriods(out.From, out.To, in.Complete, evidence, nextEpicWeek)
	groups := [2][]entity.EpicFlowPeriod{out.Periods, out.Weeks}
	seen := make(map[entity.ID]bool, len(in.Tasks))
	for i := range in.Tasks {
		facts := &in.Tasks[i]
		if facts.Task.ID.IsZero() || seen[facts.Task.ID] {
			continue
		}
		seen[facts.Task.ID] = true
		task := prepareEpicFlowTask(facts, out.To, in.EvidencePeriod)
		for _, periods := range groups {
			task.recordEvents(periods)
			task.recordReopenCohort(periods, out.To)
			for j := range periods {
				period := &periods[j]
				task.summarizePeriod(period, period.To.Equal(out.To))
			}
		}
	}
	for _, periods := range groups {
		for i := range periods {
			period := &periods[i]
			finishEpicFlowPeriod(period)
			out.Partial = out.Partial || period.Partial
		}
	}
	return out
}

func finishEpicFlowPeriod(period *entity.EpicFlowPeriod) {
	rate := &period.ReopenRate
	if !rate.Partial && rate.Denominator > 0 {
		rate.Value = new(float64(rate.Numerator) / float64(rate.Denominator))
	}
	if period.Scope == nil || period.Done == nil {
		period.SnapshotMembers = nil
	} else if *period.Scope > 0 {
		period.Progress = new(float64(*period.Done) / float64(*period.Scope))
		slices.SortFunc(*period.SnapshotMembers, func(a, b entity.EpicFlowSnapshotMember) int {
			return bytes.Compare(a.Task.ID[:], b.Task.ID[:])
		})
	}
	slices.SortFunc(period.Events, func(a, b entity.EpicFlowEvent) int {
		return cmp.Or(a.At.Compare(b.At), bytes.Compare(a.Task.ID[:], b.Task.ID[:]), cmp.Compare(a.Kind, b.Kind), bytes.Compare(a.EventID[:], b.EventID[:]))
	})
}

func nextEpicMonth(at time.Time) time.Time {
	return time.Date(at.Year(), at.Month()+1, 1, 0, 0, 0, 0, time.UTC)
}

func nextEpicWeek(at time.Time) time.Time {
	sinceMonday := (int(at.Weekday()) + 6) % 7
	return time.Date(at.Year(), at.Month(), at.Day()+7-sinceMonday, 0, 0, 0, 0, time.UTC)
}

func epicFlowPeriods(from, to time.Time, complete bool, evidence entity.Period, boundary func(time.Time) time.Time) []entity.EpicFlowPeriod {
	periods := make([]entity.EpicFlowPeriod, 0, 13)
	for from.Before(to) {
		next := boundary(from)
		if next.After(to) {
			next = to
		}
		partial := !complete || !epicEvidenceCovers(evidence, from, next)
		period := entity.EpicFlowPeriod{
			From: from, To: next, Partial: partial, Events: []entity.EpicFlowEvent{},
			ReopenRate: entity.EpicFlowReopenRate{FollowUpDays: _epicReopenDays, Partial: partial},
		}
		if complete && (next.Equal(to) || epicEvidenceAt(evidence, next, false)) {
			period.Scope, period.Done = new(0), new(0)
			period.SnapshotMembers = new([]entity.EpicFlowSnapshotMember{})
		}
		periods = append(periods, period)
		from = next
	}
	return periods
}

type epicFlowTask struct {
	facts      *entity.EpicFlowTaskFacts
	evidence   entity.Period
	history    entity.Period
	membership epicFlowTrack[entity.EpicFlowMembership]
	completion epicFlowTrack[entity.EpicFlowCompletion]
	first      epicFirstCompletion
	anchor     bool
}

func prepareEpicFlowTask(facts *entity.EpicFlowTaskFacts, to time.Time, evidence *entity.Period) epicFlowTask {
	covered := epicIntersectEvidence(evidence, facts.EvidencePeriod)
	task := epicFlowTask{facts: facts, evidence: covered, history: covered}
	task.history.From = nil
	if facts.HistoryFrom != nil {
		task.history.From = epicLaterTime(covered.From, facts.HistoryFrom)
	}
	changes := slices.Clone(facts.Changes)
	slices.SortFunc(changes, func(a, b entity.EpicFlowChange) int {
		return cmp.Or(a.At.Compare(b.At), cmp.Compare(a.EventKey, b.EventKey), bytes.Compare(a.EventID[:], b.EventID[:]))
	})
	seen := make(map[entity.ID]bool, len(changes))
	for i := range changes {
		change := &changes[i]
		if change.At.IsZero() || change.At.After(to) || change.At.Before(facts.CreatedAt) || seen[change.EventID] {
			continue
		}
		if !change.EventID.IsZero() {
			seen[change.EventID] = true
		}
		if change.Parent != nil {
			task.membership.add(change, change.Parent.Before, change.Parent.After)
		}
		if change.Status != nil {
			task.completion.add(change, change.Status.Before, change.Status.After)
		}
	}
	task.anchor = !facts.CreatedAt.IsZero() && task.history.From != nil && epicEvidenceAt(task.history, to, false)
	task.first = task.firstEpicCompletion()
	return task
}

func (t *epicFlowTask) memberAt(at time.Time, after bool) epicFlowState[entity.EpicFlowMembership] {
	created := t.facts.CreatedAt
	if !created.IsZero() && (at.Before(created) || !after && at.Equal(created)) {
		return epicFlowState[entity.EpicFlowMembership]{value: entity.EpicMembershipOutside}
	}
	var snapshot entity.EpicFlowMembership
	if t.anchor {
		snapshot = t.facts.CurrentMembership
	}
	return t.membership.at(at, after, t.history, snapshot)
}

func (t *epicFlowTask) completionAt(at time.Time, after bool) epicFlowState[entity.EpicFlowCompletion] {
	var snapshot entity.EpicFlowCompletion
	if t.anchor {
		snapshot = t.facts.CurrentCompletion
	}
	return t.completion.at(at, after, t.history, snapshot)
}

func (t *epicFlowTask) summarizePeriod(period *entity.EpicFlowPeriod, final bool) {
	created := t.facts.CreatedAt
	if !created.IsZero() && !created.Before(period.To) {
		return
	}
	start := period.From
	if created.After(start) {
		start = created
	}
	if t.history.From == nil || !epicEvidenceCovers(t.history, start, period.To) {
		period.Partial = true
	}
	membership := entity.EpicMembershipUnknown
	if epicEvidenceAt(t.evidence, period.To, false) {
		membership = t.memberAt(period.To, false).value
	}
	if current := t.facts.CurrentMembership; final && current != entity.EpicMembershipUnknown {
		period.Partial = period.Partial || membership != entity.EpicMembershipUnknown && membership != current
		membership = current
	}
	switch membership {
	case entity.EpicMembershipOutside:
		return
	case entity.EpicMembershipUnknown:
		period.Scope, period.Done, period.Partial = nil, nil, true
		return
	case entity.EpicMembershipInside:
		if period.Scope != nil {
			*period.Scope++
		}
	}
	status := entity.EpicCompletionUnknown
	if epicEvidenceAt(t.evidence, period.To, false) {
		status = t.completionAt(period.To, false).value
	}
	if current := t.facts.CurrentCompletion; final && current != entity.EpicCompletionUnknown {
		period.Partial = period.Partial || status != entity.EpicCompletionUnknown && status != current
		status = current
	}
	switch status {
	case entity.EpicCompletionUnknown:
		period.Done, period.Partial = nil, true
	case entity.EpicCompletionDone:
		if period.Done != nil {
			*period.Done++
		}
	case entity.EpicCompletionOpen, entity.EpicCompletionTerminal:
	}
	if period.Scope != nil && period.Done != nil {
		*period.SnapshotMembers = append(*period.SnapshotMembers, entity.EpicFlowSnapshotMember{
			Task: t.facts.Task, Done: status == entity.EpicCompletionDone, TerminalWithoutDelivery: status == entity.EpicCompletionTerminal,
		})
	}
}

func epicPeriodAt(periods []entity.EpicFlowPeriod, at time.Time) *entity.EpicFlowPeriod {
	if len(periods) == 0 || at.Before(periods[0].From) {
		return nil
	}
	i := sort.Search(len(periods), func(i int) bool { return at.Before(periods[i].To) })
	if i >= len(periods) {
		return nil
	}
	return &periods[i]
}

func (t *epicFlowTask) recordEvents(periods []entity.EpicFlowPeriod) {
	created := t.facts.CreatedAt
	if p := epicPeriodAt(periods, created); p != nil {
		if after := t.memberAt(created, true); after.value == entity.EpicMembershipInside {
			p.Created++
			p.Events = append(p.Events, t.event(created, cmp.Or(t.facts.CreatedEventID, after.source), entity.EpicFlowCreated))
		}
	}
	for i := range t.membership {
		change := &t.membership[i]
		p := epicPeriodAt(periods, change.at)
		if p == nil || change.at.Equal(created) {
			continue
		}
		before := t.memberAt(change.at, false).value
		after := t.memberAt(change.at, true).value
		switch {
		case before == entity.EpicMembershipUnknown || after == entity.EpicMembershipUnknown:
			p.Partial = true
		case before == entity.EpicMembershipOutside && after == entity.EpicMembershipInside:
			p.Added++
			p.Events = append(p.Events, t.event(change.at, change.source, entity.EpicFlowAdded))
		case before == entity.EpicMembershipInside && after == entity.EpicMembershipOutside:
			p.Removed++
			p.Events = append(p.Events, t.event(change.at, change.source, entity.EpicFlowRemoved))
		}
	}
	for i := range t.completion {
		change := &t.completion[i]
		p := epicPeriodAt(periods, change.at)
		if p == nil || change.at.Equal(created) {
			continue
		}
		before := t.memberAt(change.at, false).value
		after := t.memberAt(change.at, true).value
		if before == entity.EpicMembershipOutside && after == entity.EpicMembershipOutside {
			continue
		}
		if before != entity.EpicMembershipInside || after != entity.EpicMembershipInside {
			// Simultaneous parent and status changes provide no order in the epic.
			p.Partial = true
			continue
		}
		t.recordCompletion(p, change)
	}
}

func (t *epicFlowTask) recordCompletion(p *entity.EpicFlowPeriod, change *epicFlowTransition[entity.EpicFlowCompletion]) {
	before := t.completionAt(change.at, false).value
	after := t.completionAt(change.at, true).value
	switch {
	case before == entity.EpicCompletionUnknown || after == entity.EpicCompletionUnknown:
		p.Partial = true
	case before != entity.EpicCompletionDone && after == entity.EpicCompletionDone:
		if t.first.uncertainFrom != nil && !change.at.Before(*t.first.uncertainFrom) {
			p.Partial = true
		}
	case before == entity.EpicCompletionDone && after == entity.EpicCompletionOpen:
		p.Reopened++
		p.Events = append(p.Events, t.event(change.at, change.source, entity.EpicFlowReopened))
	}
}

func (t *epicFlowTask) event(at time.Time, source entity.ID, kind entity.EpicFlowEventKind) entity.EpicFlowEvent {
	return entity.EpicFlowEvent{Task: t.facts.Task, At: at.UTC(), Kind: kind, EventID: source}
}
