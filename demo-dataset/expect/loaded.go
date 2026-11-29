package expect

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

const activityCIFile = "activity-ci.json"

// SourceFacts adds provider facts that cannot be represented by a v1 binding.
// IDs reference the source manifest. Neither planned outcomes nor the fixture
// generator's timestamps and report totals are inputs to this calculator.
type SourceFacts struct {
	SchemaVersion string        `json:"schema_version"`
	Provider      string        `json:"provider"`
	MergeRequests []ObservedMR  `json:"merge_requests"`
	Runs          []ObservedRun `json:"runs"`
}

type ObservedMR struct {
	ID         string         `json:"id"`
	Author     string         `json:"author"`
	AuthorKind string         `json:"author_kind"`
	Draft      bool           `json:"draft"`
	ReviewMode string         `json:"review_mode"`
	Reviewers  *[]string      `json:"reviewers"`
	LinkExempt bool           `json:"link_exempt"`
	Events     []ReviewEvent  `json:"events"`
	Links      []EvidenceLink `json:"links"`
}

type ReviewEvent struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	Actor     string    `json:"actor"`
	ActorKind string    `json:"actor_kind"`
	Reviewers *[]string `json:"reviewers"`
}

type EvidenceLink struct {
	TaskID string `json:"task_id"`
	Status string `json:"status"`
	From   string `json:"from"`
	To     string `json:"to"`
}

type ObservedRun struct {
	ID                string            `json:"id"`
	Outcome           string            `json:"outcome"`
	FinishedAt        string            `json:"finished_at"`
	JobsComplete      bool              `json:"jobs_complete"`
	ExecutionManifest bool              `json:"execution_manifest"`
	DurationSeconds   *int64            `json:"duration_seconds"`
	Jobs              []ObservedJob     `json:"jobs"`
	Reports           []ObservedReport  `json:"reports"`
	ExpectedChecks    *[]string         `json:"expected_checks"`
	ExpectedReports   *[]ExpectedReport `json:"expected_reports"`
}

type ObservedJob struct {
	ID               string            `json:"id"`
	Configuration    string            `json:"configuration"`
	Outcome          string            `json:"outcome"`
	AllowFailure     *bool             `json:"allow_failure"`
	AttemptsComplete bool              `json:"attempts_complete"`
	Attempts         []ObservedAttempt `json:"attempts"`
}

type ObservedAttempt struct {
	ID              string           `json:"id"`
	Number          int              `json:"number"`
	Outcome         string           `json:"outcome"`
	FailureReason   string           `json:"failure_reason"`
	DurationSeconds *int64           `json:"duration_seconds"`
	StartedAt       string           `json:"started_at"`
	Reports         []ObservedReport `json:"reports"`
}

type ExpectedReport struct {
	JobID  string `json:"job_id"`
	Format string `json:"format"`
	Scope  string `json:"scope"`
}

type ObservedReport struct {
	ID       string `json:"id"`
	Path     string `json:"path"`
	Format   string `json:"format"`
	Scope    string `json:"scope"`
	Complete bool   `json:"complete"`
}

type loadedSource struct {
	manifest dataset.SourceManifest
	facts    SourceFacts
	bindings map[string]dataset.Binding
	reports  map[string]parsedReport
}

func loadSource(path string) (*loadedSource, error) {
	s := &loadedSource{
		bindings: map[string]dataset.Binding{},
		reports:  map[string]parsedReport{},
	}
	if err := dataset.ReadJSON(path, &s.manifest); err != nil {
		return nil, err
	}
	if err := s.manifest.Validate(); err != nil {
		return nil, err
	}
	// os.Root keeps paths from the manifest inside the export directory,
	// including symlinks. Parse the very bytes whose hash was checked.
	root, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()
	body, err := s.verifiedFile(root, activityCIFile)
	if err != nil {
		return nil, err
	}
	if err := dataset.Decode(body, &s.facts); err != nil {
		return nil, fmt.Errorf("%s: %w", activityCIFile, err)
	}
	if s.facts.SchemaVersion != "1" || !slices.Contains([]string{"gitlab", "github", "jenkins"}, s.facts.Provider) {
		return nil, fmt.Errorf("unsupported activity/CI facts version or provider")
	}
	for _, object := range s.manifest.Objects {
		if s.bindings[object.DatasetID].DatasetID != "" {
			return nil, fmt.Errorf("duplicate binding for %s", object.DatasetID)
		}
		s.bindings[object.DatasetID] = object
	}
	if err := s.checkFacts(root); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *loadedSource) verifiedFile(root *os.Root, path string) ([]byte, error) {
	expected, ok := s.manifest.CleanedFiles[path]
	if !ok || !filepath.IsLocal(path) || path != filepath.Clean(path) {
		return nil, fmt.Errorf("file %q has no safe cleaned_files entry", path)
	}
	data, err := root.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read verified file %q: %w", path, err)
	}
	if actual := fmt.Sprintf("%x", sha256.Sum256(data)); !strings.EqualFold(expected, actual) {
		return nil, fmt.Errorf("SHA-256 mismatch for %q", path)
	}
	return data, nil
}

func (s *loadedSource) event(id string) time.Time {
	at, _ := time.Parse(time.RFC3339, s.bindings[id].EventTime.UTC)
	return at
}

func (s *loadedSource) runTime(run ObservedRun) time.Time {
	if run.FinishedAt == "" {
		return s.event(run.ID)
	}
	finished, _ := time.Parse(time.RFC3339, run.FinishedAt)
	return finished
}

func (s *loadedSource) checkFacts(root *os.Root) error {
	seen := map[string]bool{}
	bind := func(id, kind string) error {
		if seen[id] || s.bindings[id].Identity.ObjectKind != kind {
			return fmt.Errorf("%s has missing, duplicate or wrong %s binding", id, kind)
		}
		seen[id] = true
		return nil
	}
	for _, mr := range s.facts.MergeRequests {
		if err := bind(mr.ID, "merge_request"); err != nil {
			return err
		}
		if !slices.Contains([]string{"review", "comments", "unknown"}, mr.ReviewMode) || mr.Author == "" || !validActorKind(mr.AuthorKind) {
			return fmt.Errorf("%s: invalid author or review mode", mr.ID)
		}
		for _, e := range mr.Events {
			if err := bind(e.ID, "mr_event"); err != nil {
				return err
			}
			if s.event(e.ID).Before(s.event(mr.ID)) || !validActorKind(e.ActorKind) ||
				(e.ActorKind == "human" && e.Actor == "") || !slices.Contains(
				[]string{"ready", "draft", "review", "comment", "merge", "close", "reopen", "reviewers"}, e.Kind) {
				return fmt.Errorf("%s: invalid MR event", e.ID)
			}
		}
		for _, link := range mr.Links {
			from, err := time.Parse(time.RFC3339, link.From)
			if err != nil || from.Nanosecond() != 0 || from.Before(s.event(mr.ID)) || !slices.Contains([]string{"confirmed", "candidate"}, link.Status) || link.TaskID == "" {
				return fmt.Errorf("%s: invalid task link", mr.ID)
			}
			if link.To != "" {
				to, err := time.Parse(time.RFC3339, link.To)
				if err != nil || to.Nanosecond() != 0 || !to.After(from) {
					return fmt.Errorf("%s: invalid task link end", mr.ID)
				}
			}
		}
	}
	asOf, _ := time.Parse(time.RFC3339, s.manifest.AsOf)
	for _, run := range s.facts.Runs {
		if err := bind(run.ID, "ci_run"); err != nil {
			return err
		}
		if !validOutcome(run.Outcome) || !validDuration(run.DurationSeconds) || s.bindings[run.ID].SHA == "" {
			return fmt.Errorf("%s: invalid CI run", run.ID)
		}
		if run.FinishedAt == "" {
			if terminal(run.Outcome) {
				return fmt.Errorf("%s: terminal run has no finished_at", run.ID)
			}
		} else {
			finished, err := time.Parse(time.RFC3339, run.FinishedAt)
			if err != nil || finished.Nanosecond() != 0 || finished.Before(s.event(run.ID)) || !finished.Before(asOf) {
				return fmt.Errorf("%s: invalid run finished_at", run.ID)
			}
		}
		if s.facts.Provider == "jenkins" && !run.ExecutionManifest && len(run.Jobs) > 0 {
			return fmt.Errorf("%s: Jenkins job attempts require an execution manifest", run.ID)
		}
		if err := checkPolicy(run); err != nil {
			return err
		}
		if err := s.loadReports(root, run.Reports, bind); err != nil {
			return err
		}
		for _, job := range run.Jobs {
			if err := bind(job.ID, "ci_job"); err != nil {
				return err
			}
			if err := s.checkJob(root, run, job, bind); err != nil {
				return err
			}
		}
	}
	for id, object := range s.bindings {
		if slices.Contains([]string{"merge_request", "mr_event", "ci_run", "ci_job", "ci_attempt", "report"}, object.Identity.ObjectKind) && !seen[id] {
			return fmt.Errorf("binding %s has no activity/CI facts", id)
		}
	}
	return nil
}

func (s *loadedSource) checkJob(root *os.Root, run ObservedRun, job ObservedJob, bind func(string, string) error) error {
	if job.Configuration == "" || !validOutcome(job.Outcome) {
		return fmt.Errorf("%s: missing configuration or invalid outcome", job.ID)
	}
	numbers := map[int]bool{}
	for _, a := range job.Attempts {
		if err := bind(a.ID, "ci_attempt"); err != nil {
			return err
		}
		if a.Number < 1 || numbers[a.Number] || !validOutcome(a.Outcome) || !validDuration(a.DurationSeconds) || s.event(a.ID).Before(s.event(run.ID)) {
			return fmt.Errorf("%s: invalid attempt number, time or outcome", a.ID)
		}
		numbers[a.Number] = true
		if a.StartedAt != "" {
			start, err := time.Parse(time.RFC3339, a.StartedAt)
			if err != nil || start.After(s.event(a.ID)) || start.Before(s.event(run.ID)) || start.Nanosecond() != 0 {
				return fmt.Errorf("%s: invalid attempt start", a.ID)
			}
		}
		if err := s.loadReports(root, a.Reports, bind); err != nil {
			return err
		}
	}
	ordered := slices.Clone(job.Attempts)
	slices.SortFunc(ordered, func(a, b ObservedAttempt) int { return a.Number - b.Number })
	for i := 1; i < len(ordered); i++ {
		prevEnd := s.event(ordered[i-1].ID)
		next := ordered[i]
		start, _ := time.Parse(time.RFC3339, next.StartedAt)
		if s.event(next.ID).Before(prevEnd) || (!start.IsZero() && start.Before(prevEnd)) {
			return fmt.Errorf("%s: attempt times contradict attempt order", job.ID)
		}
	}
	if job.AttemptsComplete {
		for n := 1; n <= len(numbers); n++ {
			if !numbers[n] {
				return fmt.Errorf("%s: missing attempt %d in complete history", job.ID, n)
			}
		}
	}
	return nil
}

func (s *loadedSource) loadReports(root *os.Root, reports []ObservedReport, bind func(string, string) error) error {
	for _, r := range reports {
		if err := bind(r.ID, "report"); err != nil {
			return err
		}
		if !slices.Contains([]string{"junit", "cobertura"}, r.Format) || r.Scope == "" || s.bindings[r.ID].SHA == "" {
			return fmt.Errorf("%s: invalid report format, scope or SHA", r.ID)
		}
		body, err := s.verifiedFile(root, r.Path)
		if err != nil {
			return err
		}
		s.reports[r.ID] = parseReport(body, r.Format)
	}
	return nil
}

func checkPolicy(run ObservedRun) error {
	if run.ExpectedChecks != nil {
		seen := map[string]bool{}
		for _, id := range *run.ExpectedChecks {
			if id == "" || seen[id] {
				return fmt.Errorf("%s: empty or duplicate expected check", run.ID)
			}
			seen[id] = true
		}
	}
	if run.ExpectedReports != nil {
		seen := map[ExpectedReport]bool{}
		for _, r := range *run.ExpectedReports {
			if r.Scope == "" || !slices.Contains([]string{"junit", "cobertura"}, r.Format) || seen[r] {
				return fmt.Errorf("%s: invalid or duplicate expected report", run.ID)
			}
			seen[r] = true
		}
	}
	return nil
}

func validActorKind(kind string) bool {
	return slices.Contains([]string{"human", "bot", "system", "unknown"}, kind)
}

func validDuration(n *int64) bool { return n == nil || *n >= 0 }

func validOutcome(outcome string) bool {
	return slices.Contains([]string{"success", "failure", "timeout", "canceled", "skipped", "manual", "unstable", "unknown"}, outcome)
}

// BuildLoaded computes independent expectations for locally exported source parts.
func BuildLoaded(paths []string, tasks *dataset.TaskFile, settings *dataset.Settings) (*dataset.ExpectedFile, error) {
	if len(paths) == 0 {
		return nil, fmt.Errorf("at least one source manifest is required")
	}
	taskAsOf, err := time.Parse(time.RFC3339, tasks.AsOf)
	if err != nil {
		return nil, fmt.Errorf("task as_of: %w", err)
	}
	taskEnd, err := time.Parse(time.RFC3339, tasks.Period.To)
	if err != nil || taskEnd.After(taskAsOf) {
		return nil, fmt.Errorf("task period must end by as_of")
	}
	file := &dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{}}
	seen := map[[2]string]bool{}
	sources := make([]*loadedSource, 0, len(paths))
	for _, path := range paths {
		source, err := loadSource(path)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		m := source.manifest
		key := [2]string{m.OrganizationID, m.InstanceID}
		sourceEnd, _ := time.Parse(time.RFC3339, m.Backfill.To)
		if seen[key] || m.Backfill.From != tasks.Period.From || m.AsOf != tasks.AsOf || sourceEnd.After(taskEnd) {
			return nil, fmt.Errorf("%s: duplicate source or source window differs from task model", path)
		}
		seen[key] = true
		sources = append(sources, source)
	}
	for i, source := range sources {
		records, err := source.records(tasks, settings)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", paths[i], err)
		}
		file.Records = append(file.Records, records...)
	}
	slices.SortFunc(file.Records, func(a, b dataset.Expected) int { return strings.Compare(a.ID, b.ID) })
	return file, file.Validate()
}
