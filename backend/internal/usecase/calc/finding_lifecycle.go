package calc

import (
	"cmp"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_findingHistoryMissing = "finding_history_unavailable"
	_findingHistoryPartial = "finding_history_partial"
	_findingCohortEmpty    = "no_eligible_findings"
	_maxLifecycleEvidence  = 12
)

type lifecycleTally struct {
	values   []float64
	evidence []entity.ScopedMetricEvidence
}

type lifecycleState struct {
	general   lifecycleTally
	byGroup   map[string]*lifecycleTally
	newCode   lifecycleTally
	fixedCode lifecycleTally
	newlySeen lifecycleTally
	rules     lifecycleTally
	moved     lifecycleTally
	fixed     lifecycleTally
	triaged   lifecycleTally
	reopened  lifecycleTally
	decisions map[string]*lifecycleTally
	covered   int
	missing   int
}

type findingChange struct {
	kind   string
	sample entity.FindingHistorySample
}

// FindingLifecycle evaluates the requested window for visible canonical findings. Security facts
// never enter code measurements, and no security group exists without a visible security occurrence.
func (*UseCase) FindingLifecycle(rows []entity.FindingDetail, history map[entity.ID]entity.FindingHistory, window entity.Window) entity.FindingLifecycle {
	out := entity.FindingLifecycle{Window: window}
	code, security := lifecycleState{}, lifecycleState{byGroup: map[string]*lifecycleTally{}, decisions: map[string]*lifecycleTally{}}
	var hasCode, hasSecurity bool
	for i := range rows {
		row := &rows[i]
		var state *lifecycleState
		switch {
		case row.Kind == entity.FindingCode:
			state, hasCode = &code, true
		case entity.SensitiveFinding(row.Kind):
			state, hasSecurity = &security, true
		default:
			continue
		}
		h := history[row.ID]
		changes, covered, missing := findingChanges(h, window)
		if covered {
			state.covered++
		}
		if !covered || missing {
			state.missing++
		}
		if row.State == entity.FindingOpen || row.State == entity.FindingNewlyObserved {
			if !row.FirstSeenAt.IsZero() && !row.FirstSeenAt.After(window.To) {
				age := window.To.Sub(row.FirstSeenAt).Seconds()
				evidence := findingMetricEvidence(row, "первое наблюдение "+row.FirstSeenAt.UTC().Format(time.DateOnly))
				state.general.add(age, evidence)
				if state == &security {
					group := row.Kind + "/" + cmp.Or(row.Observation.NativeSeverity, "unknown")
					getLifecycleTally(state.byGroup, group).add(age, evidence)
				}
			}
		}
		if state == &code {
			state.takeCode(row, changes, h.Decisions, window)
		} else {
			state.takeSecurity(row, changes, h.Decisions, window)
		}
	}
	if hasCode {
		out.Metrics = append(out.Metrics, distribution("C24", "", &code.general, window, 0, true, true)...)
		out.Metrics = append(out.Metrics, codeBacklog(&code, window)...)
	}
	if hasSecurity {
		out.Metrics = append(out.Metrics, distribution("S31", "", &security.general, window, 0, false, true)...)
		keys := make([]string, 0, len(security.byGroup))
		for group := range security.byGroup {
			keys = append(keys, group)
		}
		slices.Sort(keys)
		for _, group := range keys {
			out.Metrics = append(out.Metrics, distribution("S31", group, security.byGroup[group], window, 0, false, true)...)
		}
		out.Metrics = append(out.Metrics, distribution("S32", "", &security.fixed, window, security.missing, false, false)...)
		out.Metrics = append(out.Metrics, distribution("S33", "", &security.triaged, window, 0, false, false)...)
		out.Metrics = append(out.Metrics, lifecycleCount("S36", "", &security.reopened, len(security.reopened.values), security.covered, security.missing, window))
		out.Metrics = append(out.Metrics, dispositionShares(security.decisions, window)...)
	}
	return out
}

func findingChanges(history entity.FindingHistory, window entity.Window) (changes []findingChange, covered, missing bool) {
	var previous *entity.FindingHistorySample
	var seen, fixed bool
	missing = history.Limited && len(history.Samples) != 0 && !history.Samples[0].At.Before(window.From)
	for i := range history.Samples {
		s := &history.Samples[i]
		inWindow := withinWindow(s.At, window)
		if !s.Observable || !entity.ValidGitSHA(s.SHA) {
			missing = missing || inWindow
			previous = nil
			continue
		}
		kind := ""
		switch {
		case previous == nil:
			if s.Present && !seen {
				kind = "observed"
			}
		case previous.Provenance != s.Provenance:
			if previous.Present != s.Present {
				kind = "settings"
			}
			fixed = false
			missing = missing || inWindow
		case previous.SHA == s.SHA:
			if s.Present != previous.Present {
				missing = missing || inWindow
				previous = nil
				continue
			}
		default:
			covered = covered || inWindow
			switch {
			case previous.Present && !s.Present:
				fixed = !exceptedAt(history.Decisions, previous.At) && !exceptedAt(history.Decisions, s.At)
				if fixed {
					kind = "resolved"
				}
			case !previous.Present && s.Present && fixed:
				fixed = false
				if !exceptedAt(history.Decisions, s.At) {
					kind = "reopened"
				}
			case !previous.Present && s.Present && !seen:
				if !exceptedAt(history.Decisions, s.At) {
					kind = "new"
				}
			case !previous.Present && s.Present:
				kind = "observed"
			case previous.Present && s.Present && s.Moved && !previous.Moved:
				kind = "moved"
			}
		}
		if s.Present {
			seen = true
		}
		previous = s
		if inWindow && kind != "" {
			changes = append(changes, findingChange{kind, *s})
		}
	}
	return changes, covered, missing
}

func (s *lifecycleState) takeCode(row *entity.FindingDetail, changes []findingChange, decisions []entity.FindingHumanDecision, window entity.Window) {
	for _, ch := range changes {
		evidence := changeMetricEvidence(row, ch)
		switch ch.kind {
		case "new", "reopened":
			s.newCode.add(1, evidence)
		case "resolved":
			s.fixedCode.add(1, evidence)
		case "observed":
			s.newlySeen.add(1, evidence)
		case "settings":
			s.rules.add(1, evidence)
		case "moved":
			s.moved.add(1, evidence)
		}
	}
	if s.decisions == nil {
		s.decisions = make(map[string]*lifecycleTally)
	}
	if d := latestFindingDisposition(decisions, window); d != nil {
		getLifecycleTally(s.decisions, d.Kind).add(1, decisionMetricEvidence(row, d))
	}
}

func (s *lifecycleState) takeSecurity(row *entity.FindingDetail, changes []findingChange, decisions []entity.FindingHumanDecision, window entity.Window) {
	var fixed, reopened bool
	for _, ch := range changes {
		switch {
		case ch.kind == "resolved" && !fixed && !row.FirstSeenAt.IsZero() && !row.FirstSeenAt.After(ch.sample.At):
			s.fixed.add(ch.sample.At.Sub(row.FirstSeenAt).Seconds(), changeMetricEvidence(row, ch))
			fixed = true
		case ch.kind == "reopened" && !reopened:
			s.reopened.add(1, changeMetricEvidence(row, ch))
			reopened = true
		}
	}
	for i := range decisions {
		d := &decisions[i]
		if row.FirstSeenAt.IsZero() || d.At.Before(row.FirstSeenAt) {
			continue
		}
		if withinWindow(d.At, window) {
			s.triaged.add(d.At.Sub(row.FirstSeenAt).Seconds(), decisionMetricEvidence(row, d))
		}
		break
	}
	if d := latestFindingDisposition(decisions, window); d != nil {
		getLifecycleTally(s.decisions, d.Kind).add(1, decisionMetricEvidence(row, d))
	}
}

func exceptedAt(decisions []entity.FindingHumanDecision, at time.Time) bool {
	return slices.ContainsFunc(decisions, func(d entity.FindingHumanDecision) bool {
		return d.Approved && d.EffectiveFrom != nil && d.ExpiresAt != nil && !d.At.After(at) &&
			!at.Before(*d.EffectiveFrom) && at.Before(*d.ExpiresAt) && (d.WithdrawnAt == nil || at.Before(*d.WithdrawnAt))
	})
}

func latestFindingDisposition(decisions []entity.FindingHumanDecision, window entity.Window) *entity.FindingHumanDecision {
	for i := len(decisions) - 1; i >= 0; i-- {
		if decisions[i].Approved && withinWindow(decisions[i].At, window) {
			return &decisions[i]
		}
	}
	return nil
}

func withinWindow(at time.Time, window entity.Window) bool {
	return !at.Before(window.From) && at.Before(window.To)
}

func getLifecycleTally(m map[string]*lifecycleTally, k string) *lifecycleTally {
	if m[k] == nil {
		m[k] = &lifecycleTally{}
	}
	return m[k]
}

func (t *lifecycleTally) add(value float64, evidence entity.ScopedMetricEvidence) {
	t.values = append(t.values, value)
	if len(t.evidence) < _maxLifecycleEvidence && !slices.ContainsFunc(t.evidence, func(e entity.ScopedMetricEvidence) bool { return e.ID == evidence.ID }) {
		t.evidence = append(t.evidence, evidence)
	}
}

func findingMetricEvidence(row *entity.FindingDetail, basis string) entity.ScopedMetricEvidence {
	return entity.ScopedMetricEvidence{ID: row.ID, Label: row.Observation.RuleID + " · " + basis}
}

func changeMetricEvidence(row *entity.FindingDetail, ch findingChange) entity.ScopedMetricEvidence {
	return findingMetricEvidence(row, ch.sample.At.UTC().Format(time.DateOnly)+" · "+ch.sample.SHA)
}

func decisionMetricEvidence(row *entity.FindingDetail, d *entity.FindingHumanDecision) entity.ScopedMetricEvidence {
	return findingMetricEvidence(row, d.At.UTC().Format(time.DateOnly))
}

func lifecycleValue(id, estimator, group, unit string, tally *lifecycleTally, window entity.Window, missing int) entity.ScopedMetric {
	return entity.ScopedMetric{
		SeriesPoint: entity.SeriesPoint{
			MetricID: id, Estimator: estimator, Unit: unit,
			Point: entity.Point{Start: window.From, End: window.To, State: entity.StateUnknown, ReasonCode: _findingHistoryMissing, MissingCount: missing},
		},
		Group: group, Evidence: tally.evidence,
	}
}

func distribution(id, group string, tally *lifecycleTally, window entity.Window, missing int, includeOldest, useP90 bool) []entity.ScopedMetric {
	measures := []struct {
		estimator string
		rank      int
	}{{EstimatorP50, 50}, {EstimatorP85, 85}}
	if useP90 {
		measures[1] = struct {
			estimator string
			rank      int
		}{"p90", 90}
	}
	if includeOldest {
		measures = append(measures, struct {
			estimator string
			rank      int
		}{"oldest", 100})
	}
	out := make([]entity.ScopedMetric, 0, len(measures))
	slices.Sort(tally.values)
	for _, m := range measures {
		p := lifecycleValue(id, m.estimator, group, UnitSeconds, tally, window, missing)
		if n := len(tally.values); n != 0 {
			p.N, p.LowSample = new(n), n < _lowSample
			setLifecycleValue(&p.Point, percentile(tally.values, m.rank), missing)
		} else if missing == 0 {
			p.State, p.ReasonCode = entity.StateNotApplicable, _findingCohortEmpty
		}
		out = append(out, p)
	}
	return out
}

func setLifecycleValue(p *entity.Point, value float64, missing int) {
	p.State, p.ReasonCode, p.Value = entity.StateAssessed, "", num(value)
	if missing > 0 {
		p.State, p.ReasonCode = entity.StateProvisional, _findingHistoryPartial
	}
}

func lifecycleCount(id, estimator string, tally *lifecycleTally, value, assessed, missing int, window entity.Window) entity.ScopedMetric {
	p := lifecycleValue(id, estimator, "", UnitCount, tally, window, missing)
	if assessed != 0 || value != 0 {
		p.N = new(assessed)
		setLifecycleValue(&p.Point, float64(value), missing)
	}
	return p
}

func codeBacklog(code *lifecycleState, window entity.Window) []entity.ScopedMetric {
	introduced, fixed := len(code.newCode.values), len(code.fixedCode.values)
	net := lifecycleTally{evidence: append(slices.Clone(code.newCode.evidence), code.fixedCode.evidence...)}
	metrics := make([]entity.ScopedMetric, 0, 9)
	metrics = append(metrics, lifecycleCount("C25", "net", &net, introduced-fixed, code.covered, code.missing, window))
	for _, measure := range []struct {
		estimator string
		tally     *lifecycleTally
	}{
		{"new", &code.newCode}, {"resolved", &code.fixedCode}, {"newly_observed", &code.newlySeen}, {"settings_changed", &code.rules}, {"moved", &code.moved},
	} {
		metrics = append(metrics, lifecycleCount("C25", measure.estimator, measure.tally, len(measure.tally.values), code.covered, code.missing, window))
	}
	for _, kind := range []string{entity.ExceptionAcceptedRisk, entity.ExceptionFalsePositive, entity.ExceptionNotApplicable} {
		t := getLifecycleTally(code.decisions, kind)
		metrics = append(metrics, lifecycleCount("C25", kind, t, len(t.values), 1, 0, window))
	}
	return metrics
}

func dispositionShares(decisions map[string]*lifecycleTally, window entity.Window) []entity.ScopedMetric {
	total := 0
	for _, t := range decisions {
		total += len(t.values)
	}
	out := make([]entity.ScopedMetric, 0, 4)
	for _, kind := range []string{entity.ExceptionFalsePositive, entity.ExceptionAcceptedRisk, entity.ExceptionNotApplicable, entity.FindingHumanConfirmed} {
		t := getLifecycleTally(decisions, kind)
		p := lifecycleValue("S37", kind, "", UnitRatio, t, window, 0)
		if total > 0 {
			p.N, p.LowSample = new(total), total < _lowSample
			p.Numerator, p.Denominator = num(float64(len(t.values))), num(float64(total))
			setLifecycleValue(&p.Point, *p.Numerator / *p.Denominator, 0)
		} else {
			p.State, p.ReasonCode = entity.StateNotApplicable, _findingCohortEmpty
		}
		out = append(out, p)
	}
	return out
}

func lifecycleDefinition(id, name, unit, formula string, estimators ...string) Definition {
	catalog := _securityCatalog
	if strings.HasPrefix(id, "C") {
		catalog = _codeCatalog
	}
	d := Definition{
		ID: id, Version: 1, Name: name, Unit: unit, Formula: formula, CatalogRef: catalog + strings.ToLower(id),
		Inputs: _comparisonInputs, Roles: _findingRoles, Estimators: estimators,
	}
	if len(estimators) != 0 {
		d.Parameters = map[string]any{"estimators": estimators}
	}
	return d
}
