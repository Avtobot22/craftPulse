package view

import (
	"cmp"
	"sort"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _epicReopenDays = 30

type epicFirstCompletion struct {
	at            time.Time
	source        entity.ID
	uncertainFrom *time.Time
}

// First completion precedes any rework and is proven from the task's creation,
// including work it did under another parent. A gap cannot promote a later
// completion to the first one.
func (t *epicFlowTask) firstEpicCompletion() epicFirstCompletion {
	created := t.facts.CreatedAt
	if created.IsZero() {
		return epicFirstCompletion{uncertainFrom: &t.facts.CreatedAt}
	}
	initial := t.completionAt(created, true)
	if initial.value == entity.EpicCompletionDone {
		return epicFirstCompletion{at: created, source: cmp.Or(t.facts.CreatedEventID, initial.source)}
	}
	if initial.value == entity.EpicCompletionUnknown || t.history.From == nil || !epicEvidenceAt(t.history, created, false) {
		return epicFirstCompletion{uncertainFrom: &t.facts.CreatedAt}
	}
	lastUncompleted := created
	for i := range t.completion {
		change := &t.completion[i]
		if !change.at.After(created) {
			continue
		}
		if !epicEvidenceAt(t.history, change.at, false) {
			break
		}
		before := t.completionAt(change.at, false).value
		after := t.completionAt(change.at, true).value
		if before == entity.EpicCompletionUnknown || before == entity.EpicCompletionDone || after == entity.EpicCompletionUnknown {
			return epicFirstCompletion{uncertainFrom: &lastUncompleted}
		}
		if after == entity.EpicCompletionDone {
			return epicFirstCompletion{at: change.at, source: change.source}
		}
		lastUncompleted = change.at
	}
	return epicFirstCompletion{uncertainFrom: t.history.To}
}

func (t *epicFlowTask) recordReopenCohort(periods []entity.EpicFlowPeriod, cut time.Time) {
	if t.first.uncertainFrom != nil {
		for i := range periods {
			p := &periods[i]
			from := p.From
			if t.first.uncertainFrom.After(from) {
				from = *t.first.uncertainFrom
			}
			if t.possiblyInEpic(from, p.To) {
				p.ReopenRate.Incomplete++
				p.ReopenRate.Partial = true
			}
		}
		return
	}
	p := epicPeriodAt(periods, t.first.at)
	if p == nil {
		return
	}
	before := t.memberAt(t.first.at, false).value
	after := t.memberAt(t.first.at, true).value
	switch {
	case before == entity.EpicMembershipOutside && after == entity.EpicMembershipOutside:
		return
	case after == entity.EpicMembershipInside && (before == entity.EpicMembershipInside || t.first.at.Equal(t.facts.CreatedAt)):
		p.Closed++
		p.Events = append(p.Events, t.event(t.first.at, t.first.source, entity.EpicFlowClosed))
	default:
		p.Partial = true
		p.ReopenRate.Incomplete++
		p.ReopenRate.Partial = true
		return
	}
	rate := &p.ReopenRate
	end := t.first.at.UTC().AddDate(0, 0, _epicReopenDays)
	if end.After(cut) {
		rate.Immature++
		return
	}
	reopened, observed := t.observedReopen(t.first.at, end)
	if !observed {
		rate.Incomplete++
		rate.Partial = true
		return
	}
	rate.Denominator++
	if reopened {
		rate.Numerator++
	}
}

// A status change follows the same task after completion even if its parent
// changes. A task contributes at most once to the numerator.
func (t *epicFlowTask) observedReopen(from, to time.Time) (reopened, complete bool) {
	if t.history.From == nil || !epicEvidenceCovers(t.history, from, to) {
		return false, false
	}
	state := entity.EpicCompletionDone
	start := sort.Search(len(t.completion), func(i int) bool { return t.completion[i].at.After(from) })
	for i := start; i < len(t.completion); i++ {
		at := t.completion[i].at
		if !at.Before(to) {
			break
		}
		before := t.completionAt(at, false).value
		after := t.completionAt(at, true).value
		if before != state || after == entity.EpicCompletionUnknown {
			return false, false
		}
		reopened = reopened || before == entity.EpicCompletionDone && after == entity.EpicCompletionOpen
		state = after
	}
	return reopened, state == t.completionAt(to, false).value
}

func (t *epicFlowTask) possiblyInEpic(from, to time.Time) bool {
	if t.facts.CreatedAt.After(from) {
		from = t.facts.CreatedAt
	}
	if !from.Before(to) {
		return false
	}
	if t.memberAt(from, true).value != entity.EpicMembershipOutside || t.memberAt(to, false).value != entity.EpicMembershipOutside {
		return true
	}
	start := sort.Search(len(t.membership), func(i int) bool { return !t.membership[i].at.Before(from) })
	for i := start; i < len(t.membership) && t.membership[i].at.Before(to); i++ {
		at := t.membership[i].at
		if t.memberAt(at, false).value != entity.EpicMembershipOutside || t.memberAt(at, true).value != entity.EpicMembershipOutside {
			return true
		}
	}
	return false
}
