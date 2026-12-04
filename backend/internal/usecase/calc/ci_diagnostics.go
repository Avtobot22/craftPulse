package calc

import (
	"cmp"
	"encoding/hex"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (*UseCase) CalculateProjectCIDiagnostics(facts []entity.ProjectCIRunFacts, window entity.ProjectCITimeQuery) entity.ProjectCIDiagnostics {
	source := ciSource{asOf: window.To}
	names := make(map[entity.ID]string, len(facts))
	for i := range facts {
		f := &facts[i]
		runs := ciRunsOf(entity.CIFacts{Provider: f.Provider, Runs: []entity.CIRunVersion{f.Run}, Attempts: f.Attempts})
		runs[0].hasChildren = f.HasChildren
		source.runs = append(source.runs, runs[0])
		names[f.Run.RunID] = f.SourceName
	}
	p := period{start: window.From, end: window.To}
	var out entity.ProjectCIDiagnostics
	for i := range ciTimingDefinitions {
		d := &ciTimingDefinitions[i]
		for _, estimator := range d.Estimators {
			point := source.point(d.ID, estimator, p)
			out.Timings = append(out.Timings, entity.SeriesPoint{MetricID: d.ID, Estimator: estimator, Unit: ciUnit(*d, estimator), Point: point})
		}
	}
	out.RetryFlips, out.ComparableJobs = source.retryEvidence(names, p)
	out.FlippedJobs = len(out.RetryFlips)
	out.RetryFlips = out.RetryFlips[:min(10, out.FlippedJobs)]
	out.Scheduled, out.ScheduledUnknown = source.scheduledCohorts(names, p)
	return out
}

func (c *ciSource) retryEvidence(names map[entity.ID]string, p period) (flips []entity.CIRetryFlip, comparableJobs int) {
	for i := range c.runs {
		r := &c.runs[i]
		if !r.in(p) || r.version.SHA == "" || !r.complete {
			continue
		}
		for j := range r.jobs {
			job := &r.jobs[j]
			_, terminal := c.retryFlip(job)
			if !job.complete || !terminal {
				continue
			}
			comparableJobs++
			var failed *entity.CIAttemptVersion
			for k := range job.attempts {
				a := &job.attempts[k]
				if ciFailure(c.attemptClass(a)) && a.FinishedAt != nil {
					failed = a
				}
				if c.attemptClass(a) != "success" || failed == nil || a.FinishedAt == nil || a.FinishedAt.Before(*failed.FinishedAt) {
					continue
				}
				var retry *float64
				if c.durationKnown(a) {
					retry = num(float64(*a.DurationS))
				}
				flips = append(flips, entity.CIRetryFlip{
					RunID: r.version.RunID, SourceName: names[r.version.RunID], SHA: r.version.SHA,
					Failed: failed.AttemptID, Passed: a.AttemptID, JobKey: a.JobKey, Config: hex.EncodeToString(a.ConfigFingerprint),
					FailureReason: failed.FailureKind, FailedAt: *failed.FinishedAt, PassedAt: *a.FinishedAt, Before: failed.AttemptNo, After: a.AttemptNo, RetrySeconds: retry,
				})
				break
			}
		}
	}
	slices.SortFunc(flips, func(a, b entity.CIRetryFlip) int {
		return cmp.Or(b.PassedAt.Compare(a.PassedAt), cmp.Compare(a.Passed.String(), b.Passed.String()))
	})
	return flips, comparableJobs
}

func (c *ciSource) scheduledCohorts(names map[entity.ID]string, p period) (out []entity.CIScheduledCohort, unknown int) {
	type cohort struct {
		entity.CIScheduledCohort
		sample []float64
		latest time.Time
	}
	groups := make(map[string]*cohort)
	for i := range c.runs {
		r := &c.runs[i]
		v := &r.version
		if !r.in(p) || v.ParentRunID != nil || v.TriggerSource != "schedule" {
			continue
		}
		if v.RefName == "" || !r.complete || r.hasChildren || len(r.jobs) == 0 {
			unknown++
			continue
		}
		// Run IDs are deliberately absent from the job-set ID. Configuration fingerprints carry matrix/shard identity.
		jobConfigs := make([]string, 0, len(r.jobs))
		for _, j := range r.jobs {
			a := &j.attempts[0]
			jobConfigs = append(jobConfigs, a.JobKey+"\x00"+hex.EncodeToString(a.ConfigFingerprint))
		}
		slices.Sort(jobConfigs)
		d := newDigest()
		d.text("scheduled jobs/1")
		d.text(v.DefinitionVersion)
		for _, config := range jobConfigs {
			d.text(config)
		}
		config := hex.EncodeToString(d.sum()[:8])
		d.id(v.AreaID)
		d.text(v.RefName)
		d.text(cmp.Or(v.WorkflowID, v.WorkflowName))
		key := hex.EncodeToString(d.sum())
		g := groups[key]
		if g == nil {
			g = &cohort{CIScheduledCohort: entity.CIScheduledCohort{AreaID: v.AreaID, SourceName: names[v.RunID], Workflow: cmp.Or(v.WorkflowName, v.WorkflowID), Ref: v.RefName, Config: config, Outcomes: map[string]int{}}}
			groups[key] = g
		}
		g.Runs++
		g.Outcomes[c.runClass(r)]++
		if seconds := elapsed(v.StartedAt, v.FinishedAt); seconds != nil {
			g.sample = append(g.sample, *seconds)
		}
		if v.FinishedAt.After(g.latest) {
			g.latest, g.ExampleRunID = *v.FinishedAt, v.RunID
		}
	}
	out = make([]entity.CIScheduledCohort, 0, len(groups))
	for _, group := range groups {
		row := group.CIScheduledCohort
		if row.Timed = len(group.sample); row.Timed > 0 {
			slices.Sort(group.sample)
			row.P50, row.P85, row.P95 = num(percentile(group.sample, 50)), num(percentile(group.sample, 85)), num(percentile(group.sample, 95))
		}
		out = append(out, row)
	}
	slices.SortFunc(out, func(a, b entity.CIScheduledCohort) int {
		return cmp.Or(cmp.Compare(b.Runs, a.Runs), cmp.Compare(a.SourceName, b.SourceName), cmp.Compare(a.Ref, b.Ref), cmp.Compare(a.Workflow, b.Workflow), cmp.Compare(a.Config, b.Config), cmp.Compare(a.AreaID.String(), b.AreaID.String()))
	})
	return out, unknown
}
