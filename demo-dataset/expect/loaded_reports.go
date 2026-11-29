package expect

import (
	"slices"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type runReport struct {
	ref     ObservedReport
	attempt string
	config  string
	parsed  parsedReport
}

func (w loadedWindow) reportMetrics(run ObservedRun) []dataset.Expected {
	var tests, coverage []runReport
	add := func(r ObservedReport, attempt, config string) {
		entry := runReport{ref: r, attempt: attempt, config: config}
		if w.reportUsable(run, r) {
			entry.parsed = w.source.reports[r.ID]
		}
		switch r.Format {
		case "junit":
			tests = append(tests, entry)
		case "cobertura":
			coverage = append(coverage, entry)
		}
	}
	for _, report := range run.Reports {
		add(report, "", "")
	}
	for _, job := range run.Jobs {
		for _, a := range job.Attempts {
			for _, r := range a.Reports {
				add(r, a.ID, job.Configuration)
			}
		}
	}
	out := w.testMetrics(run, tests)
	return append(out, w.coverageMetrics(run, coverage)...)
}

type testGroup struct{ suite, config, attempt string }
type executionID struct {
	test    caseID
	attempt string
}

type testGroupCounts struct {
	executions map[executionID]string
	conflict   bool
}

func (w loadedWindow) testMetrics(run ObservedRun, reports []runReport) []dataset.Expected {
	groups := map[testGroup]*testGroupCounts{}
	get := func(group testGroup) *testGroupCounts {
		if groups[group] == nil {
			groups[group] = &testGroupCounts{executions: map[executionID]string{}}
		}
		return groups[group]
	}
	all := get(testGroup{})
	var valid int
	var unbound bool
	for _, r := range reports {
		if !r.parsed.valid {
			continue
		}
		valid++
		unbound = unbound || r.attempt == ""
		attempt := get(testGroup{config: r.config, attempt: r.attempt})
		config := get(testGroup{config: r.config})
		for _, test := range r.parsed.tests {
			id := executionID{test.id, r.attempt}
			for _, counts := range []*testGroupCounts{
				all, attempt, config, get(testGroup{suite: test.id.suite}),
				get(testGroup{suite: test.id.suite, config: r.config}),
				get(testGroup{suite: test.id.suite, config: r.config, attempt: r.attempt}),
			} {
				if prev, ok := counts.executions[id]; ok && prev != test.outcome {
					counts.conflict = true
					continue
				}
				counts.executions[id] = test.outcome
			}
		}
	}
	if valid == 0 {
		b := w.record("I19", "executions").filter("measure", "executions")
		b.object(run.ID)
		return []dataset.Expected{w.result(w.missingReport(b, run, reports))}
	}
	var out []dataset.Expected
	for group, counts := range groups {
		outcomes := map[string]int64{}
		for _, outcome := range counts.executions {
			outcomes[outcome]++
		}
		for _, m := range []struct {
			key, unit, outcome string
			value              int64
		}{
			{"distinct_cases", "cases", "", int64(len(counts.distinctCases()))},
			{"executions", "executions", "", int64(len(counts.executions))},
			{"executions", "executions", "pass", outcomes["pass"]},
			{"executions", "executions", "fail", outcomes["fail"]},
			{"executions", "executions", "error", outcomes["error"]},
			{"executions", "executions", "skip", outcomes["skip"]},
		} {
			b := w.record("I19", m.unit).filter("measure", m.key)
			for _, f := range []struct{ key, value string }{
				{"suite", group.suite}, {"config", group.config}, {"attempt", group.attempt}, {"outcome", m.outcome},
			} {
				if f.value != "" {
					b.filter(f.key, f.value)
				}
			}
			for id, outcome := range counts.executions {
				if m.outcome == "" || m.outcome == outcome {
					if id.attempt == "" {
						b.object(run.ID)
					} else {
						b.object(id.attempt)
					}
				}
			}
			b.value(m.value)
			b.n, b.rec.N = true, m.value
			switch {
			case counts.conflict:
				b.unmeasured("UNKNOWN", "conflicting_test_outcomes")
				b.rec.N = 0
			case unbound && group.attempt == "" && group.config == "":
				// An unbound report may duplicate executions already attributed to an attempt.
				bound := knownTestCount(counts, m.key, m.outcome)
				b.rec.N = bound
				b.lowerBound(bound).flag("report_attempt_unknown")
			case valid != len(reports) || !w.runComplete(run):
				b.lowerBound(m.value).flag("test_report_history_incomplete")
			}
			out = append(out, w.result(b))
		}
	}
	return out
}

func (g *testGroupCounts) distinctCases() map[caseID]bool {
	cases := map[caseID]bool{}
	for id := range g.executions {
		cases[id.test] = true
	}
	return cases
}

func knownTestCount(counts *testGroupCounts, measure, outcome string) int64 {
	cases := map[caseID]bool{}
	var executions int64
	for id, status := range counts.executions {
		if id.attempt == "" || (outcome != "" && status != outcome) {
			continue
		}
		cases[id.test] = true
		executions++
	}
	if measure == "distinct_cases" {
		return int64(len(counts.distinctCases()))
	}
	for id, status := range counts.executions {
		if id.attempt == "" && !cases[id.test] && (outcome == "" || status == outcome) {
			executions++
		}
	}
	return executions
}

func (w loadedWindow) coverageMetrics(run ObservedRun, reports []runReport) []dataset.Expected {
	var out []dataset.Expected
	if len(reports) == 0 {
		for _, m := range []string{"I25", "I26"} {
			b := w.record(m, "ratio")
			b.object(run.ID)
			out = append(out, w.result(w.missingReport(b, run, reports)))
		}
		return out
	}
	for _, r := range reports {
		record := func(metric string) *builder {
			b := w.record(metric, "ratio").filter("report_scope", r.ref.Scope).filter("report", r.ref.ID)
			if r.attempt != "" {
				b.filter("attempt", r.attempt).filter("config", r.config)
			}
			b.object(r.ref.ID)
			return b
		}
		line := record("I25")
		if !r.parsed.valid {
			line = w.missingReport(line, run, []runReport{r})
		} else {
			line.ratio(r.parsed.lines.covered, r.parsed.lines.total)
		}
		out = append(out, w.result(line))
		if r.parsed.branches != nil {
			out = append(out, w.result(record("I26").ratio(r.parsed.branches.covered, r.parsed.branches.total)))
		}
	}
	return out
}

func (w loadedWindow) missingReport(b *builder, run ObservedRun, reports []runReport) *builder {
	for _, r := range reports {
		if r.ref.Complete && !w.source.reports[r.ref.ID].valid && w.source.bindings[r.ref.ID].SHA == w.source.bindings[run.ID].SHA {
			return b.unmeasured("UNKNOWN", "malformed_report")
		}
	}
	switch {
	case slices.ContainsFunc(reports, func(r runReport) bool { return w.source.bindings[r.ref.ID].SHA != w.source.bindings[run.ID].SHA }):
		return b.unmeasured(stateNotEvaluated, "report_sha_mismatch")
	case len(reports) > 0:
		return b.unmeasured(stateNotEvaluated, "report_incomplete")
	default:
		return b.unmeasured(stateNotEvaluated, "report_missing")
	}
}
