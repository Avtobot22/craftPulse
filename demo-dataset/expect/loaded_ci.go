package expect

import (
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type outcomes map[string][]string

func (w loadedWindow) ci(runs []ObservedRun) []dataset.Expected {
	runOutcomes, jobOutcomes, attemptOutcomes := outcomes{}, outcomes{}, outcomes{}
	jobsIncomplete := w.run == "" && w.source.manifest.Completeness != "complete"
	attemptsIncomplete := jobsIncomplete
	for _, run := range runs {
		jobsIncomplete = jobsIncomplete || !run.JobsComplete || !w.attemptsAvailable(run)
		attemptsIncomplete = attemptsIncomplete || !w.runComplete(run)
		runOutcomes[run.Outcome] = append(runOutcomes[run.Outcome], run.ID)
		for _, job := range run.Jobs {
			jobOutcomes[job.Outcome] = append(jobOutcomes[job.Outcome], job.ID)
			for _, a := range job.Attempts {
				attemptOutcomes[a.Outcome] = append(attemptOutcomes[a.Outcome], a.ID)
			}
		}
	}
	var out []dataset.Expected
	for _, entry := range []struct {
		level      string
		items      outcomes
		incomplete bool
	}{
		{"run", runOutcomes, false}, {"job", jobOutcomes, jobsIncomplete}, {"attempt", attemptOutcomes, attemptsIncomplete},
	} {
		out = append(out, w.outcomeMetrics(entry.level, entry.items, entry.incomplete)...)
	}
	out = append(out, w.attemptMetrics(runs)...)
	if w.run != "" && w.source.facts.Provider == "jenkins" && runs[0].DurationSeconds != nil {
		wall := w.record("I04.build_wall_seconds", "seconds").value(*runs[0].DurationSeconds)
		wall.object(w.run)
		out = append(out, w.result(wall))
	}
	return append(out, w.runMetrics(runs)...)
}

func (w loadedWindow) outcomeMetrics(level string, items outcomes, incomplete bool) []dataset.Expected {
	final := w.record("I01", "ratio").filter("level", level)
	names := []string{"success", "failure", "timeout", "canceled", "skipped", "manual", "unstable", "unknown"}
	var total int64
	for _, name := range names {
		total += int64(len(items[name]))
		if terminal(name) {
			for _, id := range items[name] {
				final.object(id)
			}
		}
	}
	var out []dataset.Expected
	if level != "attempt" {
		final.ratio(int64(len(items["success"])), int64(len(final.rec.Cohort)))
		if len(final.rec.Cohort) == 0 && len(items["unknown"]) > 0 {
			final.unmeasured("UNKNOWN", "outcomes_unknown")
		}
		if incomplete {
			partialRatio(final, "job_history_incomplete")
		}
		out = append(out, w.result(final))
	}
	for _, name := range names {
		count := w.record("I06", level+"s").filter("level", level).filter("outcome", name)
		for _, id := range items[name] {
			count.object(id)
		}
		n := int64(len(items[name]))
		if incomplete {
			count.lowerBound(n).flag("execution_history_incomplete")
		} else {
			count.value(n).parts(n, total)
		}
		out = append(out, w.result(count))
	}
	return out
}

func terminal(status string) bool {
	return slices.Contains([]string{"success", "failure", "timeout", "unstable"}, status)
}

func (w loadedWindow) attemptMetrics(runs []ObservedRun) []dataset.Expected {
	first := w.record("I02", "ratio")
	flip := w.record("I03", "ratio")
	retries := w.record("I04", "attempts")
	retryTime := w.record("I04.seconds", "seconds")
	count := w.record("I04.total_attempts", "attempts")
	totalTime := w.record("I04.execution_seconds", "seconds")
	reasons := map[string]*builder{}
	var successfulFirst, comparable, flipped, retrySeconds, executionSeconds int64
	incomplete := w.run == "" && w.source.manifest.Completeness != "complete"
	firstIncomplete := incomplete
	var retryTimeIncomplete, executionIncomplete bool
	for _, run := range runs {
		incomplete = incomplete || !run.JobsComplete || !w.attemptsAvailable(run)
		firstIncomplete = firstIncomplete || !run.JobsComplete || !w.attemptsAvailable(run)
		for _, job := range run.Jobs {
			incomplete = incomplete || !job.AttemptsComplete
			attempts := slices.Clone(job.Attempts)
			slices.SortFunc(attempts, func(a, b ObservedAttempt) int { return a.Number - b.Number })
			if len(attempts) == 0 {
				firstIncomplete = firstIncomplete || !job.AttemptsComplete
				continue
			}
			if a := attempts[0]; a.Number == 1 && a.Outcome != "unknown" {
				first.object(job.ID)
				if a.Outcome == "success" {
					successfulFirst++
				}
			} else {
				firstIncomplete = true
			}
			if job.AttemptsComplete && allTerminal(attempts) {
				comparable++
				flip.object(job.ID)
				if isFlip(attempts) {
					flipped++
					for _, a := range attempts {
						w.attemptInterval(flip, a)
					}
				}
			}
			for _, a := range attempts {
				count.object(a.ID)
				totalTime.object(a.ID)
				w.attemptInterval(totalTime, a)
				duration, known := w.attemptDuration(a)
				executionSeconds += duration
				executionIncomplete = executionIncomplete || !known
				if a.Number > 1 {
					retries.object(a.ID)
					retryTime.object(a.ID)
					w.attemptInterval(retryTime, a)
					retrySeconds += duration
					retryTimeIncomplete = retryTimeIncomplete || !known
				}
				if a.Outcome == "failure" || a.Outcome == "timeout" {
					reason := a.FailureReason
					if reason == "" {
						reason = "unknown"
					}
					b := reasons[reason]
					if b == nil {
						b = w.record("I07", "attempts").filter("native_reason", reason)
						reasons[reason] = b
					}
					b.object(a.ID)
				}
			}
		}
	}
	first.ratio(successfulFirst, int64(len(first.rec.Cohort)))
	flip.ratio(flipped, comparable)
	flip.n, flip.rec.N = true, comparable
	if firstIncomplete {
		partialRatio(first, "first_outcome_incomplete")
	}
	if incomplete {
		partialRatio(flip, "attempt_history_incomplete")
	}
	boundedCounts := []struct {
		b          *builder
		value      int64
		incomplete bool
	}{
		{retries, int64(len(retries.rec.Cohort)), incomplete},
		{retryTime, retrySeconds, incomplete || retryTimeIncomplete},
		{count, int64(len(count.rec.Cohort)), incomplete},
		{totalTime, executionSeconds, incomplete || executionIncomplete},
	}
	out := []dataset.Expected{w.result(first), w.result(flip)}
	for _, item := range boundedCounts {
		if item.incomplete {
			item.b.lowerBound(item.value).flag("execution_history_incomplete")
		} else {
			item.b.value(item.value)
		}
		out = append(out, w.result(item.b))
	}
	if len(reasons) == 0 {
		reasons[""] = w.record("I07", "attempts")
	}
	for _, b := range reasons {
		n := int64(len(b.rec.Cohort))
		b.value(n)
		if incomplete {
			b.lowerBound(n).flag("attempt_history_incomplete")
		}
		out = append(out, w.result(b))
	}
	return out
}

func allTerminal(attempts []ObservedAttempt) bool {
	return !slices.ContainsFunc(attempts, func(a ObservedAttempt) bool { return !terminal(a.Outcome) })
}

func isFlip(attempts []ObservedAttempt) bool {
	failed := false
	for _, a := range attempts {
		if a.Outcome == "success" && failed {
			return true
		}
		failed = failed || a.Outcome == "failure"
	}
	return false
}

func partialRatio(b *builder, reason string) {
	if b.rec.Value == nil {
		b.unmeasured("UNKNOWN", reason)
		return
	}
	b.rec.State = "PROVISIONAL"
	b.flag(reason)
}

func (w loadedWindow) attemptInterval(b *builder, a ObservedAttempt) {
	if a.StartedAt == "" {
		return
	}
	start, _ := time.Parse(time.RFC3339, a.StartedAt)
	b.objectInterval(a.ID, "execution", span{from: start, to: w.source.event(a.ID), offset: start.Format("Z07:00")})
}

func (w loadedWindow) attemptDuration(a ObservedAttempt) (int64, bool) {
	if a.DurationSeconds != nil {
		return *a.DurationSeconds, true
	}
	if a.StartedAt == "" {
		return 0, false
	}
	start, _ := time.Parse(time.RFC3339, a.StartedAt)
	return seconds(w.source.event(a.ID).Sub(start)), true
}

func (w loadedWindow) attemptsAvailable(run ObservedRun) bool {
	return w.source.facts.Provider != "jenkins" || run.ExecutionManifest
}

func (w loadedWindow) runMetrics(runs []ObservedRun) []dataset.Expected {
	allowed := w.record("I05", "ratio")
	missingChecks := w.record("I08", "ratio")
	missingReports := w.record("I09", "ratio")
	completeness := w.record("I10", "ratio")
	var allowedCount, checkTotal, checkMissing, reportTotal, reportMissing, complete int64
	var checkPolicy, reportPolicy, allowCapability, checksPartial, reportsPartial bool
	for _, run := range runs {
		completeness.object(run.ID)
		if w.runComplete(run) {
			complete++
		}
		knownAllow := w.source.facts.Provider == "gitlab" && !slices.ContainsFunc(run.Jobs, func(j ObservedJob) bool {
			return j.Outcome == "unknown" || (j.Outcome == "failure" && j.AllowFailure == nil)
		})
		allowCapability = allowCapability || knownAllow
		if run.Outcome == "success" && w.runComplete(run) && knownAllow {
			allowed.object(run.ID)
			if slices.ContainsFunc(run.Jobs, func(j ObservedJob) bool { return j.Outcome == "failure" && *j.AllowFailure }) {
				allowedCount++
			}
		}
		if run.ExpectedChecks != nil {
			checkPolicy = true
			checksPartial = checksPartial || !run.JobsComplete || !w.attemptsAvailable(run)
			missingChecks.object(run.ID)
			checkTotal += int64(len(*run.ExpectedChecks))
			for _, id := range *run.ExpectedChecks {
				if !slices.ContainsFunc(run.Jobs, func(j ObservedJob) bool { return j.ID == id && (terminal(j.Outcome) || j.Outcome == "canceled") }) {
					checkMissing++
				}
			}
		}
		if run.ExpectedReports != nil {
			reportPolicy = true
			reportsPartial = reportsPartial || !w.runComplete(run)
			missingReports.object(run.ID)
			reportTotal += int64(len(*run.ExpectedReports))
			for _, expected := range *run.ExpectedReports {
				if !w.hasReport(run, expected) {
					reportMissing++
				}
			}
		}
	}
	allowed.ratio(allowedCount, int64(len(allowed.rec.Cohort)))
	if !allowCapability {
		allowed.unmeasured(stateNotEvaluated, "allow_failure_unavailable")
	}
	setPolicyRatio(missingChecks, checkPolicy, checkMissing, checkTotal)
	setPolicyRatio(missingReports, reportPolicy, reportMissing, reportTotal)
	if checksPartial && checkMissing > 0 {
		missingChecks.unmeasured("UNKNOWN", "check_history_incomplete")
	}
	if reportsPartial && reportMissing > 0 {
		missingReports.unmeasured("UNKNOWN", "report_history_incomplete")
	}
	if w.run != "" || w.source.manifest.Completeness == "complete" {
		completeness.ratio(complete, int64(len(runs)))
	} else {
		completeness.unmeasured(stateBounded, "eligible_run_total_unknown")
		n := w.record("I10.imported_runs", "runs").value(int64(len(runs)))
		n.rec.Cohort = slices.Clone(completeness.rec.Cohort)
		return []dataset.Expected{w.result(allowed), w.result(missingChecks), w.result(missingReports), w.result(completeness), w.result(n)}
	}
	return []dataset.Expected{w.result(allowed), w.result(missingChecks), w.result(missingReports), w.result(completeness)}
}

func setPolicyRatio(b *builder, known bool, missing, total int64) {
	if !known {
		b.unmeasured(stateNotEvaluated, "expected_composition_unset")
		return
	}
	b.ratio(missing, total)
	b.n, b.rec.N = true, total
}

func (w loadedWindow) runComplete(run ObservedRun) bool {
	return run.JobsComplete && w.attemptsAvailable(run) && !slices.ContainsFunc(run.Jobs, func(j ObservedJob) bool { return !j.AttemptsComplete })
}

func (w loadedWindow) hasReport(run ObservedRun, expected ExpectedReport) bool {
	matches := func(r ObservedReport) bool {
		return r.Format == expected.Format && r.Scope == expected.Scope && w.reportUsable(run, r)
	}
	if expected.JobID == "" {
		return slices.ContainsFunc(run.Reports, matches)
	}
	for _, job := range run.Jobs {
		if job.ID != expected.JobID {
			continue
		}
		for _, a := range job.Attempts {
			if slices.ContainsFunc(a.Reports, matches) {
				return true
			}
		}
	}
	return false
}

func (w loadedWindow) reportUsable(run ObservedRun, r ObservedReport) bool {
	return r.Complete && w.source.reports[r.ID].valid && w.source.bindings[r.ID].SHA == w.source.bindings[run.ID].SHA
}
