package expect

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type signal uint8

const (
	_unknown signal = iota
	_no
	_yes
	_excluded
)

func either(a, b signal) signal {
	if a == _yes || b == _yes {
		return _yes
	}
	if a == _unknown || b == _unknown {
		return _unknown
	}
	return _no
}

type activityIndex struct {
	run             map[string]map[string]dataset.Expected
	ready           map[string]bool
	assignments     map[string]signal
	noAnswer        map[string]bool
	responseUnknown map[string]bool
	codeRequired    map[string][]string
}

func indexActivity(activity *dataset.ExpectedFile, period dataset.Window, asOf string) activityIndex {
	a := activityIndex{
		run: map[string]map[string]dataset.Expected{}, ready: map[string]bool{}, assignments: map[string]signal{},
		noAnswer: map[string]bool{}, responseUnknown: map[string]bool{}, codeRequired: map[string][]string{},
	}
	var assignmentRows []dataset.Expected
	for _, r := range activity.Records {
		if r.Step != "period" || r.Period != period || r.AsOf != asOf || r.State == "PROVISIONAL" {
			continue
		}
		if ids := r.Filters["run"]; len(ids) == 1 {
			if a.run[ids[0]] == nil {
				a.run[ids[0]] = map[string]dataset.Expected{}
			}
			key := r.MetricID
			if key == "I06" {
				if !slices.Equal(r.Filters["level"], []string{"run"}) || len(r.Filters["outcome"]) != 1 {
					continue
				}
				key += "." + r.Filters["outcome"][0]
			}
			a.run[ids[0]][key] = r
			continue
		}
		if r.MetricID == "A20" && r.Denominator != nil {
			org := r.Scope["organization_id"]
			a.codeRequired[org] = unique(append(a.codeRequired[org], r.Cohort...))
		}
		var cohorts []map[string]bool
		switch {
		case r.MetricID == "A10":
			assignmentRows = append(assignmentRows, r)
			cohorts = []map[string]bool{a.ready}
		case r.MetricID == "A05" && len(r.Filters["reason"]) == 0:
			cohorts = []map[string]bool{a.ready, a.noAnswer}
		case r.MetricID == "A05" && slices.Equal(r.Filters["reason"], []string{"no_reviewer"}):
			for _, id := range r.Cohort {
				a.assignments[id] = _yes
			}
		case r.MetricID == "A05" && slices.Equal(r.Filters["reason"], []string{"awaiting_response"}):
			for _, id := range r.Cohort {
				a.assignments[id] = _no
			}
		case r.MetricID == "A05" && slices.Equal(r.Filters["reason"], []string{"response_unknown"}):
			cohorts = []map[string]bool{a.responseUnknown}
		}
		for _, cohort := range cohorts {
			for _, id := range r.Cohort {
				cohort[id] = true
			}
		}
	}
	// A05 only identifies assignments for pending reviews. Use the A10 count when
	// it determines the assignment state of every other MR with a visible field.
	for _, r := range assignmentRows {
		if r.State != stateAssessed || r.Numerator == nil {
			continue
		}
		unassigned, err := r.Numerator.Int64()
		if err != nil {
			continue
		}
		var remaining []string
		for _, id := range r.Cohort {
			switch a.assignments[id] {
			case _yes:
				unassigned--
			case _unknown:
				remaining = append(remaining, id)
			}
		}
		if unassigned == 0 || unassigned == int64(len(remaining)) {
			for _, id := range remaining {
				a.assignments[id] = _no
				if unassigned > 0 {
					a.assignments[id] = _yes
				}
			}
		}
	}
	return a
}

func activitySignal(r dataset.Expected) signal {
	if r.Numerator == nil || r.Denominator == nil || r.State != stateAssessed {
		return _unknown
	}
	n, err := r.Numerator.Int64()
	if err != nil {
		return _unknown
	}
	if n > 0 {
		return _yes
	}
	return _no
}

type crossInput struct {
	activity activityIndex
	changes  *dataset.ChangeFile
	links    map[string][]dataset.MergeRequest
	runs     map[string][]dataset.CIRun
	docs     map[[2]string]signal
	mrHeads  map[string]string
}

func newCrossInput(activity activityIndex, changes *dataset.ChangeFile, repos *dataset.RepoFile) crossInput {
	x := crossInput{activity: activity, changes: changes, links: map[string][]dataset.MergeRequest{},
		runs: map[string][]dataset.CIRun{}, docs: map[[2]string]signal{}, mrHeads: map[string]string{}}
	for _, repo := range repos.Repositories {
		if len(repo.DocRoots) == 0 {
			continue
		}
		result := _no
		if len(repo.BrokenLinks) > 0 || len(repo.InvalidSpecs) > 0 {
			result = _yes
		}
		x.docs[[2]string{repo.ID, repo.Head}] = result
	}
	for _, mr := range changes.MergeRequests {
		x.mrHeads[mr.ID] = mr.Head
		for _, link := range mr.TaskLinks {
			if link.Kind == "explicit" && len(link.TaskIDs) == 1 {
				task := link.TaskIDs[0]
				if strings.HasPrefix(task, mr.OrganizationID+"/") {
					x.links[task] = append(x.links[task], mr)
				}
			}
		}
	}
	for _, run := range changes.Runs {
		if run.MergeRequestID != "" {
			x.runs[run.MergeRequestID] = append(x.runs[run.MergeRequestID], run)
		}
	}
	return x
}

func (x crossInput) review(mr dataset.MergeRequest, reason string) (signal, bool) {
	a := x.activity
	if !a.ready[mr.ID] {
		if mr.FinalState == "ready" {
			return _unknown, true
		}
		return _no, true
	}
	if reason == "no_reviewer" {
		return a.assignments[mr.ID], true
	}
	if a.responseUnknown[mr.ID] {
		return _unknown, true
	}
	if a.noAnswer[mr.ID] {
		return _yes, true
	}
	return _no, true
}

func (x crossInput) onHead(mr dataset.MergeRequest, check func(map[string]dataset.Expected) signal) (signal, bool) {
	if mr.Head == "" {
		return _unknown, true
	}
	return anySignal(x.runs[mr.ID], func(run dataset.CIRun) (signal, bool) {
		if run.SHA != mr.Head || run.RepositoryID != mr.RepositoryID || run.OrganizationID != mr.OrganizationID {
			return _unknown, false
		}
		return check(x.activity.run[run.ID]), true
	})
}

func anySignal[T any](objects []T, classify func(T) (signal, bool)) (signal, bool) {
	result, applicable := _no, false
	for _, object := range objects {
		if state, include := classify(object); include {
			result = either(result, state)
			applicable = true
		}
	}
	if !applicable {
		return _unknown, false
	}
	return result, true
}

func crossRecord(b *builder, group []string, fixedDenominator bool, classify func(string) signal) dataset.Expected {
	var matched, unknown, excluded []string
	for _, id := range group {
		state := classify(id)
		if state == _yes {
			matched = append(matched, id)
		}
		if state == _unknown {
			unknown = append(unknown, id)
		}
		if state == _excluded {
			excluded = append(excluded, id)
			continue
		}
		if fixedDenominator || state != _unknown {
			b.object(id)
		}
	}
	b.rec.Breakdown = newBreakdown(len(group), matched, unknown, excluded)
	b.n, b.rec.N = true, int64(len(group))
	b.ratio(int64(len(matched)), int64(len(b.rec.Cohort)))
	if len(unknown) > 0 && (fixedDenominator || len(b.rec.Cohort) == 0) {
		b.rec.State = stateUnknown
		b.rec.Value = nil
	}
	return b.done()
}

func newBreakdown(total int, matched, unknown, excluded []string) *dataset.Breakdown {
	m, u, e := append([]string{}, matched...), append([]string{}, unknown...), append([]string{}, excluded...)
	slices.Sort(m)
	slices.Sort(u)
	slices.Sort(e)
	return &dataset.Breakdown{Total: total, Unknown: len(u), Matched: m, Unmeasured: u, Excluded: e}
}

type crossMeasure struct {
	metric, key string
}

func (x crossInput) taskRecords(c calc, wip dataset.Expected) []dataset.Expected {
	var records []dataset.Expected
	for _, m := range []crossMeasure{
		{"X01", "no_reviewer"}, {"X01", "no_human_response"},
		{"X02", "failure_or_timeout"}, {"X02", "fail_to_pass"}, {"X02", "missing_check_or_report"},
		{"X03", "any_warning"}, {"X03", "code"}, {"X03", "security"}, {"X03", "docs"},
	} {
		b := c.periodRecord(m.metric, "tasks").filter("signal", m.key)
		r := crossRecord(b, wip.Cohort, false, func(task string) signal {
			result, applicable := anySignal(x.links[task], func(mr dataset.MergeRequest) (signal, bool) {
				switch m.metric {
				case "X01":
					return x.review(mr, m.key)
				case "X02":
					result, _ := x.onHead(mr, func(rows map[string]dataset.Expected) signal { return ciSignal(rows, m.key) })
					return result, true
				default:
					if m.key == "docs" || m.key == "any_warning" {
						docs := x.docs[[2]string{mr.RepositoryID, mr.Head}]
						if m.key == "docs" || docs == _yes {
							return docs, true
						}
					}
					// No comparable code/security report was exported for the loaded MR heads.
					return _unknown, true
				}
			})
			if !applicable {
				return _excluded
			}
			return result
		})
		if wip.State == stateNotEvaluated {
			r.State = stateNotEvaluated
			r.Flags = append(r.Flags, "mapping_missing")
		}
		records = append(records, r)
	}
	return records
}

func ciSignal(rows map[string]dataset.Expected, reason string) signal {
	switch reason {
	case "failure_or_timeout":
		if activitySignal(rows["I06.unknown"]) == _yes {
			return _unknown
		}
		return either(activitySignal(rows["I06.failure"]), activitySignal(rows["I06.timeout"]))
	case "fail_to_pass":
		return activitySignal(rows["I03"])
	case "missing_check_or_report":
		return either(activitySignal(rows["I08"]), activitySignal(rows["I09"]))
	case "missing_report":
		return activitySignal(rows["I09"])
	case "allowed_failure":
		return activitySignal(rows["I05"])
	default:
		return _unknown
	}
}

func (x crossInput) successRecords(c calc) []dataset.Expected {
	successes := []string{}
	heads := map[string][2]string{}
	for _, run := range x.changes.Runs {
		if run.MergeRequestID != "" && x.mrHeads[run.MergeRequestID] != run.SHA {
			continue
		}
		if run.OrganizationID == c.org && run.SHA != "" && activitySignal(x.activity.run[run.ID]["I06.success"]) == _yes {
			successes = append(successes, run.ID)
			heads[run.ID] = [2]string{run.RepositoryID, run.SHA}
		}
	}
	var records []dataset.Expected
	for _, reason := range []string{"any_caveat", "fail_to_pass", "allowed_failure", "missing_report", "code", "security", "docs", "accepted_exception"} {
		b := c.periodRecord("X04", "runs").filter("signal", reason)
		records = append(records, crossRecord(b, unique(successes), false, func(id string) signal {
			rows := x.activity.run[id]
			switch reason {
			case "any_caveat":
				return either(either(_unknown, x.docs[heads[id]]),
					either(ciSignal(rows, "fail_to_pass"), either(ciSignal(rows, "missing_report"), ciSignal(rows, "allowed_failure"))))
			case "docs":
				return x.docs[heads[id]]
			}
			return ciSignal(rows, reason)
		}))
	}
	return records
}

func (x crossInput) chainRecords(c calc) []dataset.Expected {
	group, policy := x.activity.codeRequired[c.org]
	var records []dataset.Expected
	for _, level := range []string{"confirmed_mr", "ci_on_head", "complete_reports"} {
		b := c.periodRecord("X05", "tasks").filter("level", level)
		r := crossRecord(b, group, true, func(task string) signal {
			mrs := x.links[task]
			if len(mrs) == 0 {
				return _no
			}
			if level == "confirmed_mr" {
				return _yes
			}
			state, found := anySignal(mrs, func(mr dataset.MergeRequest) (signal, bool) {
				return x.onHead(mr, func(rows map[string]dataset.Expected) signal {
					if rows["I10"].ID == "" {
						return _unknown
					}
					if level == "ci_on_head" {
						return _yes
					}
					switch ciSignal(rows, "missing_check_or_report") {
					case _yes:
						return _no
					case _no:
						if activitySignal(rows["I10"]) == _yes {
							return _yes
						}
					}
					return _unknown
				})
			})
			if !found {
				return _no
			}
			return state
		})
		if !policy {
			r.State = stateNotEvaluated
			r.Flags = append(r.Flags, "code_required_policy_missing")
		} else if level == "complete_reports" && r.Breakdown.Unknown > 0 {
			r.Flags = append(r.Flags, "report_completeness_unknown")
		}
		records = append(records, r)
	}
	return records
}

func fixRecords(c calc, findings *DemoFindings) []dataset.Expected {
	var records []dataset.Expected
	for i, head := range findings.States[1:] {
		for _, kind := range []string{dataset.DefectTest, dataset.DefectLint, dataset.DefectSecurity, "links", "openapi"} {
			ids, statuses := []string{}, map[string]string{}
			for _, f := range head.Findings {
				if f.Kind == kind {
					ids = append(ids, f.ID)
					statuses[f.ID] = f.Status
				}
			}
			for _, status := range []string{_newFinding, _retainedFinding, _resolvedFinding, _acceptedFinding} {
				b := c.periodRecord("X06", "findings").
					scope("repository_id", findings.RepositoryID).scope("loaded_sha", findings.BaseSHA).
					scope("previous_demo_state", findings.States[i].ID).
					filter("demo_state", head.ID).filter("kind", kind).filter("status", status)
				records = append(records, crossRecord(b, ids, false, func(id string) signal {
					if statuses[id] == status {
						return _yes
					}
					return _no
				}))
			}
		}
	}
	return records
}

func demoCrossRecords(repos *dataset.RepoFile, changes *dataset.ChangeFile, tasks, activity *dataset.ExpectedFile, findings *DemoFindings) ([]dataset.Expected, error) {
	asOf, err := time.Parse(time.RFC3339, changes.AsOf)
	if err != nil {
		return nil, fmt.Errorf("changes as_of: %w", err)
	}
	x := newCrossInput(indexActivity(activity, changes.Period, changes.AsOf), changes, repos)
	var records []dataset.Expected
	for _, org := range []string{"org-1", "org-2"} {
		c := calc{org: org, asOf: asOf, period: changes.Period}
		wip := dataset.Expected{}
		for _, r := range tasks.Records {
			if r.MetricID == "T12" && (r.Step == "month" || r.Step == "period") && r.Period.To == changes.Period.To &&
				r.AsOf == changes.AsOf && len(r.Filters) == 0 && r.Scope["organization_id"] == org {
				wip = r
				break
			}
		}
		if wip.ID == "" {
			return nil, fmt.Errorf("missing T12 closing snapshot for %s", org)
		}
		c.scope = wip.Scope["projects"]
		records = append(records, x.taskRecords(c, wip)...)
		records = append(records, x.successRecords(c)...)
		records = append(records, x.chainRecords(c)...)
		if org == "org-1" {
			records = append(records, fixRecords(c, findings)...)
		}
	}
	return records, nil
}
