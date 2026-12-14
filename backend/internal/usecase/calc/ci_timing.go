package calc

import (
	"cmp"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func elapsed(start, end *time.Time) *float64 {
	if start == nil || end == nil || start.IsZero() || end.IsZero() || end.Before(*start) {
		return nil
	}
	return num(end.Sub(*start).Seconds())
}

func (c *ciSource) timingPoint(metric, estimator string, p period) entity.Point {
	t := ciTally(p)
	var sample []float64
	var sum float64
	add := func(r *ciRun, a *entity.CIAttemptVersion, v *float64, reason string) {
		if v == nil {
			ciAdd(t, r, a, nil, entity.RoleMissing, nil, reason)
			return
		}
		sample = append(sample, *v)
		sum += *v
		ciAdd(t, r, a, nil, entity.RoleNumerator, v, reason)
	}
	for i := range c.runs {
		r := &c.runs[i]
		if metric == "I16" && estimator == "censored" && r.version.ParentRunID == nil && r.version.StartedAt != nil &&
			p.has(*r.version.StartedAt) && (r.version.FinishedAt == nil || !r.version.FinishedAt.Before(p.end)) {
			if r.version.Outcome != entity.CIRunning && r.version.FinishedAt == nil {
				ciAdd(t, r, nil, nil, entity.RoleMissing, nil, "run_clock_missing")
			} else {
				add(r, nil, num(1), "open_at_window_end")
			}
			continue
		}
		if !r.in(p) {
			continue
		}
		switch metric {
		case "I11":
			if r.version.ParentRunID != nil {
				continue
			}
			start := r.version.StartedAt
			if strings.HasPrefix(estimator, "end_to_end:") {
				start = r.version.CreatedAt
			}
			add(r, nil, elapsed(start, r.version.FinishedAt), "run_clock_missing")
		case "I12", "I13":
			if !r.complete {
				ciAdd(t, r, nil, nil, entity.RoleMissing, nil, entity.ReasonHistoryIncomplete)
			}
			for _, j := range r.jobs {
				for k := range j.attempts {
					a := &j.attempts[k]
					if skippedExecution(a) || a.StartedAt == nil && c.attemptClass(a) == "manual" ||
						metric == "I13" && (estimator == "first_attempts" && j.executionNo(r, k) != 1 || estimator == "retries" && j.executionNo(r, k) <= 1) {
						continue
					}
					if metric == "I12" {
						var v *float64
						if a.StartedAt != nil && a.FinishedAt != nil && a.QueuedDurationSeconds != nil && *a.QueuedDurationSeconds >= 0 && !math.IsInf(*a.QueuedDurationSeconds, 0) {
							v = a.QueuedDurationSeconds
						}
						add(r, a, v, "native_queue_unavailable")
					} else {
						var v *float64
						if c.durationKnown(a) && a.FinishedAt != nil && *a.DurationS >= 0 {
							v = num(float64(*a.DurationS))
						}
						add(r, a, v, "execution_duration_missing")
					}
				}
			}
		case "I15", "I16":
			if r.version.ParentRunID != nil {
				continue
			}
			if metric == "I16" && c.runClass(r) != "success" {
				if estimator == "censored" {
					add(r, nil, num(1), "no_confirmed_green")
				} else {
					ciAdd(t, r, nil, nil, entity.RoleExcluded, nil, "no_confirmed_green")
				}
				continue
			}
			firstFailure, green, reason := c.requiredTimings(r)
			if reason != "" {
				add(r, nil, nil, reason)
				continue
			}
			if metric == "I15" && firstFailure != nil {
				add(r, firstFailure, elapsed(r.version.CreatedAt, firstFailure.FinishedAt), "run_clock_missing")
			} else if metric == "I15" {
				ciAdd(t, r, nil, nil, entity.RoleExcluded, nil, "no_required_failure")
			} else if estimator != "censored" {
				add(r, nil, elapsed(r.version.StartedAt, green), "green_clock_missing")
			} else if green == nil {
				add(r, nil, nil, "green_clock_missing")
			}
		}
	}
	if metric != "I13" && estimator != "censored" {
		_, rank, split := strings.Cut(estimator, ":")
		if !split {
			rank = estimator
		}
		return t.distribution(sample, []string{rank})[0]
	}
	pt := t.point()
	n := len(sample)
	pt.N, pt.LowSample = &n, n < _lowSample
	pt.State, pt.Value = entity.StateAssessed, num(sum)
	if t.missing > 0 {
		pt.State, pt.Value, pt.ReasonCode = entity.StateBounded, nil, t.reason
		pt.Bound = &entity.Bound{Kind: entity.BoundLower, Value: sum}
	}
	if metric == "I13" && n == 0 && t.missing == 0 && estimator != "retries" {
		pt.State, pt.Value = entity.StateNotApplicable, nil
	}
	return pt
}

func (c *ciSource) requiredTimings(run *ciRun) (*entity.CIAttemptVersion, *time.Time, string) {
	if !run.complete || !run.version.AllowFailureSemantics || len(run.jobs) == 0 || run.hasChildren {
		return nil, nil, "required_job_graph_unknown"
	}
	type transition struct {
		at      time.Time
		job     int
		attempt int
		start   bool
		green   bool
	}
	var events []transition
	var first *entity.CIAttemptVersion
	required := 0
	for j, job := range run.jobs {
		if job.attempts[0].AllowFailure {
			for k := 1; k < len(job.attempts); k++ {
				if !job.attempts[k].AllowFailure {
					return nil, nil, "required_job_semantics_changed"
				}
			}
			continue
		}
		if len(job.attempts) == 1 && job.attempts[0].StartedAt == nil && c.attemptClass(&job.attempts[0]) == "skipped" {
			continue
		}
		required++
		for k := range job.attempts {
			a := &job.attempts[k]
			status := c.attemptClass(a)
			if a.AllowFailure || elapsed(a.StartedAt, a.FinishedAt) == nil || a.FinishedAt.After(*run.version.FinishedAt) ||
				k > 0 && a.StartedAt.Before(*job.attempts[k-1].FinishedAt) || !ciTerminal(status) && status != "canceled" {
				return nil, nil, "required_attempt_outcome_unknown"
			}
			if ciFailure(status) && (first == nil || a.FinishedAt.Before(*first.FinishedAt)) {
				first = a
			}
			events = append(events, transition{at: *a.StartedAt, job: j, attempt: k, start: true}, transition{at: *a.FinishedAt, job: j, attempt: k, green: status == "success"})
		}
	}
	if required == 0 {
		return nil, nil, "required_job_graph_unknown"
	}
	slices.SortFunc(events, func(a, b transition) int {
		return cmp.Or(a.at.Compare(b.at), cmp.Compare(a.job, b.job), cmp.Compare(a.attempt, b.attempt), cmp.Compare(boolOrder(b.start), boolOrder(a.start)))
	})
	passing := 0
	passed := make([]bool, len(run.jobs))
	for i, event := range events {
		if passed[event.job] != event.green {
			if event.green {
				passing++
			} else {
				passing--
			}
			passed[event.job] = event.green
		}
		if (i == len(events)-1 || !events[i+1].at.Equal(event.at)) && passing == required {
			return first, &event.at, ""
		}
	}
	return first, nil, ""
}

func boolOrder(value bool) int {
	if value {
		return 1
	}
	return 0
}
