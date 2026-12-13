package github

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	_maxWorkflowAttempts = 100
	_maxWorkflowJobs     = 4000
)

type workflowJob struct {
	ID         int64   `json:"id"`
	RunID      int64   `json:"run_id"`
	RunAttempt int     `json:"run_attempt"`
	HeadSHA    string  `json:"head_sha"`
	Name       string  `json:"name"`
	Status     string  `json:"status"`
	Conclusion *string `json:"conclusion"`
	Steps      []struct {
		Conclusion string `json:"conclusion"`
	} `json:"steps"`
	Labels       *[]string  `json:"labels"`
	CreatedAt    *time.Time `json:"created_at"`
	StartedAt    *time.Time `json:"started_at"`
	CompletedAt  *time.Time `json:"completed_at"`
	AllowFailure *bool      `json:"continue_on_error"`
}

func (j workflowJob) nativeID() int64 { return j.ID }

type workflowJobConfig struct {
	key, matrix string
}

func githubJobConfig(name string) workflowJobConfig {
	// The Jobs API exposes the rendered display name. The demo gives matrix
	// jobs a trailing parenthesized list of axis values.
	if at := strings.LastIndex(name, " ("); at > 0 && strings.HasSuffix(name, ")") && at+2 < len(name)-1 {
		return workflowJobConfig{key: name[:at], matrix: "matrix:" + name[at+2:len(name)-1]}
	}
	return workflowJobConfig{key: name}
}

type workflowAttempt struct {
	number         int
	jobs           []workflowJob
	complete       bool
	mismatched     bool
	artifactStatus *envelope.CiAttemptV2ArtifactStatus
}

type workflowHistory struct {
	attempts []workflowAttempt
	cut      bool
	started  *time.Time
	finished *time.Time
}

func (s source) workflowHistory(ctx context.Context, path string, run workflowRun) (workflowHistory, error) {
	h := workflowHistory{started: run.StartedAt, cut: run.Attempt > _maxWorkflowAttempts}
	var jobCount int
	for n := 1; n <= min(run.Attempt, _maxWorkflowAttempts); n++ {
		attemptPath := path + "/attempts/" + id(int64(n))
		// The run detail already describes its sole attempt. Reruns need the
		// attempt-specific start and completion metadata.
		detail := run
		var err error
		if run.Attempt > 1 {
			// Decoding into a shallow copy overwrites shared timestamps and conclusion.
			detail = workflowRun{}
			err = s.get(ctx, "workflow_attempt", attemptPath, &detail)
		}
		if err != nil && retryCI(ctx, err) {
			return h, err
		}
		attempt := workflowAttempt{number: n}
		if err != nil {
			h.cut = true
		} else if detail.ID != run.ID || detail.Attempt != n || detail.HeadSHA != run.HeadSHA {
			h.cut = true
			attempt.mismatched = true
			h.attempts = append(h.attempts, attempt)
			continue
		}
		verified := err == nil
		err = walkCI(ctx, s, attemptPath+"/jobs", "jobs", func(job workflowJob) error {
			if job.RunID != run.ID || job.RunAttempt != 0 && job.RunAttempt != n ||
				job.HeadSHA != "" && job.HeadSHA != run.HeadSHA || job.Name == "" ||
				utf8.RuneCountInString(job.Name) > 1024 || job.Status == "" {
				return invalidCI("GitHub Actions job has invalid metadata")
			}
			if job.StartedAt != nil && job.CompletedAt != nil && job.CompletedAt.Before(*job.StartedAt) {
				if job.Status != "completed" || job.Conclusion == nil || (*job.Conclusion != "skipped" && *job.Conclusion != "cancelled") {
					return invalidCI("GitHub Actions job finished before it started")
				}
				// GitHub can invert timestamps on skipped and cancelled jobs.
				// Preserve the outcome without guessing when the job ran or
				// letting these timestamps determine the workflow finish.
				job.StartedAt, job.CompletedAt = nil, nil
			}
			if jobCount == _maxWorkflowJobs {
				return invalidCI("GitHub Actions job history exceeded its limits")
			}
			jobCount++
			attempt.jobs = append(attempt.jobs, job)
			return nil
		})
		if err != nil && retryCI(ctx, err) {
			return h, err
		}
		attempt.complete = err == nil
		h.cut = h.cut || !attempt.complete
		if verified && n == run.Attempt {
			h.useLatestAttempt(run, detail, attempt, err == nil)
		}
		h.attempts = append(h.attempts, attempt)
		if jobCount == _maxWorkflowJobs && n < run.Attempt {
			h.cut = true
			break
		}
	}
	return h, nil
}

func (h *workflowHistory) useLatestAttempt(run, detail workflowRun, attempt workflowAttempt, completeJobs bool) {
	if detail.StartedAt != nil {
		h.started = detail.StartedAt
	}
	if run.Status != "completed" || detail.Status != "completed" || !completeJobs {
		return
	}
	// There is no separate run-completed timestamp in the API. The last
	// reported job completion is the observable end of execution.
	for i := range attempt.jobs {
		job := &attempt.jobs[i]
		if job.CompletedAt != nil && (h.started == nil || !job.CompletedAt.Before(*h.started)) &&
			(h.finished == nil || job.CompletedAt.After(*h.finished)) {
			h.finished = job.CompletedAt
		}
	}
}

func retryCI(ctx context.Context, err error) bool {
	return err != nil && (ctx.Err() != nil || hasCode(err, adaptersdk.AdapterErrorCodeRateLimited) || hasCode(err, adaptersdk.AdapterErrorCodeTimeout))
}

func (h *workflowHistory) write(run workflowRun, repoID int64, m *envelope.Manifest, page *adaptersdk.Page) error {
	allowSemantics := true
	var count int
	for _, attempt := range h.attempts {
		if attempt.artifactStatus != nil {
			m.Completeness = envelope.ManifestCompletenessPartial
		}
		configs := make(map[workflowJobConfig]int)
		for i := range attempt.jobs {
			job := &attempt.jobs[i]
			configs[githubJobConfig(job.Name)]++
			allowSemantics = allowSemantics && job.AllowFailure != nil
			count++
		}
		slices.SortFunc(attempt.jobs, func(a, b workflowJob) int { return cmp.Compare(a.ID, b.ID) })
		for i := range attempt.jobs {
			job := &attempt.jobs[i]
			cfg := githubJobConfig(job.Name)
			fingerprint := cfg.matrix
			if configs[cfg] > 1 {
				// Identically rendered jobs expose no stable way to match the axes.
				h.cut = true
				fingerprint = "unresolved:" + attempt.jobID(job)
			}
			if err := attempt.writeJob(run.ID, job, cfg.key, fingerprint, m.CreatedAt, page); err != nil {
				return err
			}
		}
	}
	allowSemantics = allowSemantics && count > 0 && !h.cut
	runID := id(run.ID)
	var truncated *bool
	if h.cut {
		truncated = &h.cut
		m.Selection.Truncated = append(m.Selection.Truncated, envelope.TruncatedHistory{
			RecordKind: envelope.TruncatedHistoryRecordKindCiRun, NativeId: runID,
		})
	}
	return writeRecord(page, ciObject("ci_run", "", runID, m.CreatedAt), envelope.CiRunV2{
		ProjectNativeId: id(repoID), RefName: run.HeadBranch, Sha: run.HeadSHA, Source: optional(run.Event),
		WorkflowNativeId: optional(id(run.WorkflowID)), WorkflowName: optional(run.Name), RunAttempt: &run.Attempt,
		AllowFailureSemantics: &allowSemantics, MrNativeId: run.pullID(repoID), NativeStatus: run.Status,
		NativeConclusion: run.Conclusion, Outcome: envelope.CiRunV2Outcome(workflowOutcome(run.Status, run.Conclusion)),
		CreatedAt: run.CreatedAt, StartedAt: h.started, FinishedAt: h.finished, UpdatedAt: &run.UpdatedAt, AttemptHistoryTruncated: truncated,
	})
}

func (j workflowJob) failureKind() *string {
	if j.Conclusion == nil {
		return nil
	}
	switch *j.Conclusion {
	case "timed_out", "startup_failure":
		return j.Conclusion
	case "failure":
		for _, step := range j.Steps {
			if step.Conclusion == "failure" {
				return optional("step_failure")
			}
		}
	}
	// A generic failure alone is not evidence that a step failed.
	return nil
}

// Keep only known platform labels. Custom labels can identify individual hosts.
func (j workflowJob) runnerClass() *string {
	if j.Labels == nil {
		return nil
	}
	var platform string
	selfHosted := false
	for _, label := range *j.Labels {
		switch l := strings.ToLower(label); {
		case l == "self-hosted":
			selfHosted = true
		case l == "linux" || strings.HasPrefix(l, "ubuntu-"):
			platform = "linux"
		case l == "windows" || strings.HasPrefix(l, "windows-"):
			platform = "windows"
		case l == "macos" || strings.HasPrefix(l, "macos-"):
			platform = "macos"
		}
	}
	if selfHosted {
		platform = strings.TrimSuffix("self-hosted/"+platform, "/")
	}
	return optional(platform)
}

func (a workflowAttempt) writeJob(runID int64, job *workflowJob, key, config string, now time.Time, page *adaptersdk.Page) error {
	sum := sha256.Sum256([]byte(config))
	var duration *int
	var precise *float64
	if job.StartedAt != nil && job.CompletedAt != nil {
		seconds := job.CompletedAt.Sub(*job.StartedAt).Seconds()
		value := int(seconds)
		duration, precise = &value, &seconds
	}
	failureKind := job.failureKind()
	payload := envelope.CiAttemptV2{
		RunNativeId: id(runID), JobKey: key, JobName: job.Name, ConfigFingerprint: hex.EncodeToString(sum[:]),
		AttemptNo: a.number, RunAttempt: &a.number, NativeStatus: job.Status, NativeConclusion: job.Conclusion,
		Outcome: envelope.CiAttemptV2Outcome(workflowOutcome(job.Status, job.Conclusion)), FailureKind: failureKind,
		AllowFailure: job.AllowFailure, RunnerLabels: job.Labels, RunnerClass: job.runnerClass(),
		CreatedAt: job.CreatedAt, StartedAt: job.StartedAt, FinishedAt: job.CompletedAt,
		DurationS: duration, DurationSeconds: precise, ArtifactStatus: a.artifactStatus,
	}
	return writeRecord(page, ciObject("ci_attempt", id(runID), a.jobID(job), now), payload)
}

func (a workflowAttempt) jobID(job *workflowJob) string {
	return id(int64(a.number)) + "/" + id(job.ID)
}

func ciObject(kind, namespace, nativeID string, now time.Time) envelope.Record {
	rec := object(kind, namespace, nativeID, now)
	rec.PayloadSchema = kind + "/2"
	return rec
}

func workflowOutcome(status string, conclusion *string) string {
	if conclusion != nil && *conclusion != "" {
		switch *conclusion {
		case "success":
			return "success"
		case "failure", "timed_out", "startup_failure":
			return "failed"
		case "cancelled":
			return "canceled"
		case "skipped", "neutral":
			return "skipped"
		default:
			return "unknown"
		}
	}
	switch status {
	case "queued", "requested", "waiting", "pending", "in_progress":
		return "running"
	default:
		return "unknown"
	}
}
