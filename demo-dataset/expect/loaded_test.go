package expect

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type sourceFixture struct {
	t        *testing.T
	dir      string
	manifest dataset.SourceManifest
	facts    SourceFacts
}

func newSourceFixture(t *testing.T, provider string) *sourceFixture {
	t.Helper()
	hash := strings.Repeat("a", 64)
	return &sourceFixture{
		t:   t,
		dir: t.TempDir(),
		manifest: dataset.SourceManifest{
			SchemaVersion: "1", OrganizationID: "org-1", InstanceID: provider + "-1", SourceURL: "https://example.test",
			Edition: provider, Version: "test", Queries: []string{"read"}, Scopes: []string{"demo"},
			Backfill: dataset.Window{From: stamp(d0), To: stamp(d(10))}, AsOf: stamp(d(10)), Completeness: "complete",
			Pages: []dataset.Page{{Query: "read", Complete: true, Count: 2}}, Objects: []dataset.Binding{}, ExpectedFiles: []string{},
			Versions: map[string]string{"mapping": "1", "calculation": "1", "parser": "1", "tool": "1"},
			Hashes:   map[string]string{"rules": hash, "config": hash, "db": hash}, CleanedFiles: map[string]string{},
		},
		facts: SourceFacts{SchemaVersion: "1", Provider: provider, MergeRequests: []ObservedMR{}, Runs: []ObservedRun{}},
	}
}

func stamp(t time.Time) string { return t.Format(time.RFC3339) }
func ptr[T any](v T) *T        { return &v }

func (f *sourceFixture) bind(id, kind, sha string, at time.Time) {
	timestamp := dataset.SourceTime{UTC: stamp(at), OriginalOffset: "Z"}
	f.manifest.Objects = append(f.manifest.Objects, dataset.Binding{
		DatasetID: id, Identity: dataset.Identity{
			OrganizationID: f.manifest.OrganizationID, InstanceID: f.manifest.InstanceID, ObjectKind: kind, NativeID: "native-" + id,
		}, SHA: sha, EventTime: timestamp, ObservedTime: timestamp,
	})
}

func (f *sourceFixture) file(name string, body []byte) {
	f.t.Helper()
	if err := os.WriteFile(filepath.Join(f.dir, name), body, 0600); err != nil {
		f.t.Fatal(err)
	}
	f.manifest.CleanedFiles[name] = fmt.Sprintf("%x", sha256.Sum256(body))
}

func (f *sourceFixture) report(id, sha, format, body string) ObservedReport {
	f.bind(id, "report", sha, d(2))
	p := id + ".xml"
	f.file(p, []byte(body))
	return ObservedReport{ID: id, Path: p, Format: format, Scope: "test-scope", Complete: true}
}

func (f *sourceFixture) write() string {
	f.t.Helper()
	body, err := json.Marshal(f.facts)
	if err != nil {
		f.t.Fatal(err)
	}
	f.file(activityCIFile, body)
	path := filepath.Join(f.dir, "manifest.json")
	if err := dataset.WriteJSON(path, &f.manifest); err != nil {
		f.t.Fatal(err)
	}
	return path
}

func (f *sourceFixture) inputs() (*dataset.TaskFile, *dataset.Settings) {
	tasks := &dataset.TaskFile{SchemaVersion: "1", Period: f.manifest.Backfill, AsOf: f.manifest.AsOf, Projects: []dataset.TaskProject{}, Variants: []dataset.VariantObjects{}}
	settings := m1(30)
	settings.SchemaVersion = "1"
	settings.Targets = []dataset.TargetVersion{}
	settings.PreviewTaskIDs = []string{}
	settings.Mapping.ConfirmedAt = stamp(d0)
	settings.Mapping.Rules = append(settings.Mapping.Rules, dataset.MappingRule{
		RuleKind: "code_required_type", InstanceID: "jira-cloud-1", NativeRef: "Story", Meaning: "code_required",
	})
	tasks.Tasks = []dataset.Task{
		newStory("linked").create(d0, dataset.StatusInProgress, "S").done(d(4.5)).task(),
		newStory("candidate").create(d0, dataset.StatusInProgress, "S").task(),
	}
	for i := range tasks.Tasks {
		tasks.Tasks[i].Links = []dataset.TaskLink{}
	}
	return tasks, settings
}

func (f *sourceFixture) build() *dataset.ExpectedFile {
	f.t.Helper()
	tasks, settings := f.inputs()
	result, err := BuildLoaded([]string{f.write()}, tasks, settings)
	if err != nil {
		f.t.Fatal(err)
	}
	return result
}

func (f *sourceFixture) reviewMR() {
	f.bind("mr", "merge_request", "h1", d0)
	f.bind("ready", "mr_event", "", d(1))
	f.bind("bot", "mr_event", "", d(2))
	f.bind("author", "mr_event", "", d(3))
	f.bind("unknown", "mr_event", "", d(3))
	f.bind("review", "mr_event", "", d(4))
	f.bind("merge", "mr_event", "", d(5))
	f.facts.MergeRequests = []ObservedMR{{
		ID: "mr", Author: "same-name-account-1", AuthorKind: "human", Draft: true, ReviewMode: "review", Reviewers: nil,
		Events: []ReviewEvent{
			{ID: "ready", Kind: "ready", Actor: "same-name-account-1", ActorKind: "human"},
			{ID: "bot", Kind: "comment", Actor: "bot-1", ActorKind: "bot"},
			{ID: "author", Kind: "review", Actor: "same-name-account-1", ActorKind: "human"},
			{ID: "unknown", Kind: "review", ActorKind: "unknown"},
			{ID: "review", Kind: "review", Actor: "same-name-account-2", ActorKind: "human"},
			{ID: "merge", Kind: "merge", Actor: "same-name-account-1", ActorKind: "human"},
		},
		Links: []EvidenceLink{
			{TaskID: newStory("linked").id, Status: "confirmed", From: stamp(d(1))},
			{TaskID: newStory("candidate").id, Status: "candidate", From: stamp(d(1))},
		},
	}}
}

func (f *sourceFixture) retryRun() ObservedRun {
	f.bind("run", "ci_run", "h1", d(2))
	f.bind("linux", "ci_job", "", d(2))
	f.bind("windows", "ci_job", "", d(2))
	start := d(2).Add(time.Minute)
	add := func(id, result string, n int, start time.Time, duration int64) ObservedAttempt {
		f.bind(id, "ci_attempt", "", start.Add(time.Duration(duration)*time.Second))
		return ObservedAttempt{ID: id, Number: n, Outcome: result, StartedAt: stamp(start), DurationSeconds: ptr(duration), Reports: []ObservedReport{}}
	}
	return ObservedRun{
		ID: "run", Outcome: "success", FinishedAt: stamp(start.Add(90 * time.Second)), JobsComplete: true, ExecutionManifest: true, Reports: []ObservedReport{},
		Jobs: []ObservedJob{
			{ID: "linux", Configuration: "linux", Outcome: "success", AllowFailure: ptr(false), AttemptsComplete: true, Attempts: []ObservedAttempt{
				add("lin-1", "failure", 1, start, 60), add("lin-2", "success", 2, start.Add(time.Minute), 30),
			}},
			{ID: "windows", Configuration: "windows", Outcome: "success", AllowFailure: ptr(false), AttemptsComplete: true, Attempts: []ObservedAttempt{
				add("win-1", "success", 1, start, 40),
			}},
		},
		ExpectedChecks:  ptr([]string{"linux", "windows", "missing"}),
		ExpectedReports: ptr([]ExpectedReport{{JobID: "linux", Format: "junit", Scope: "test-scope"}}),
	}
}

func selectMetric(step string, filters map[string][]string) func(dataset.Expected) bool {
	if filters == nil {
		filters = map[string][]string{}
	}
	return func(r dataset.Expected) bool { return r.Step == step && reflect.DeepEqual(r.Filters, filters) }
}

func TestLoadedV15AndManualWeek(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "gitlab")
	f.reviewMR()
	f.facts.Runs = []ObservedRun{f.retryRun()}
	result := f.build()
	week := func(r dataset.Expected) bool { return r.Step == "week" && r.Period.To == stamp(d(4)) }
	age := get(t, result.Records, "A06", week)
	flip := get(t, result.Records, "I03", week)
	retry := get(t, result.Records, "I04.seconds", week)
	bot := get(t, result.Records, "A22", selectMetric("period", map[string][]string{"actor_kind": {"bot"}, "event_type": {"comment"}}))

	var want dataset.ExpectedFile
	if err := dataset.ReadJSON("testdata/activity-ci-manual.json", &want); err != nil {
		t.Fatal(err)
	}
	got := &dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{age, flip, retry, bot}}
	differences, err := dataset.Compare(&want, got)
	if err != nil || len(differences) != 0 {
		t.Fatalf("manual comparison: %v %v", differences, err)
	}

	response := get(t, result.Records, "A07.p50", selectMetric("period", map[string][]string{"response_kind": {"human_review"}}))
	assignment := get(t, result.Records, "A10", week)
	a20 := get(t, result.Records, "A20", week)
	t28 := get(t, result.Records, "T28", week)
	periodT28 := get(t, result.Records, "T28", selectMetric("period", nil))
	if value(t, response) != "259200" || response.N != 1 || assignment.State != "UNKNOWN" ||
		value(t, a20) != "0.500000" || value(t, t28) != "0.000000" || value(t, periodT28) != "0.500000" {
		t.Fatalf("response, reviewer capability or link metric differs: %+v %+v %+v %+v %+v", response, assignment, a20, t28, periodT28)
	}
}

func TestLoadedQueueAsOfAfterBackfill(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name, provider, mode, eventKind string
		actor, actorKind                string
		eventAt                         time.Time
		wantQueue, wantAge              string
	}{
		{"GitLab external review", "gitlab", "review", "review", "reviewer", "human", d(4), "0", "null"},
		{"GitHub external comment on boundary", "github", "comments", "comment", "reviewer", "human", d(3.5), "0", "null"},
		{"GitLab bot review", "gitlab", "review", "review", "bot", "bot", d(4), "1", "604800"},
		{"GitHub author comment", "github", "comments", "comment", "author", "human", d(4), "1", "604800"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newSourceFixture(t, tt.provider)
			f.manifest.Backfill.To = stamp(d(3.5))
			f.manifest.AsOf = stamp(d(8))
			f.bind("mr", "merge_request", "h1", d0)
			f.bind("ready", "mr_event", "", d(1))
			f.bind("response", "mr_event", "", tt.eventAt)
			f.bind("assigned", "mr_event", "", d(4.25))
			f.facts.MergeRequests = []ObservedMR{{
				ID: "mr", Author: "author", AuthorKind: "human", Draft: true, ReviewMode: tt.mode,
				Reviewers: ptr([]string{}),
				Events: []ReviewEvent{
					{ID: "ready", Kind: "ready", Actor: "author", ActorKind: "human"},
					{ID: "response", Kind: tt.eventKind, Actor: tt.actor, ActorKind: tt.actorKind},
					{ID: "assigned", Kind: "reviewers", ActorKind: "system", Reviewers: ptr([]string{"reviewer"})},
				},
				Links: []EvidenceLink{},
			}}

			tasks, settings := f.inputs()
			tasks.Period.To = tasks.AsOf
			result, err := BuildLoaded([]string{f.write()}, tasks, settings)
			if err != nil {
				t.Fatal(err)
			}
			records := result.Records
			for _, record := range records {
				switch record.MetricID {
				case "A05", "A06", "A10":
				default:
					if to, _ := time.Parse(time.RFC3339, record.Period.To); to.After(d(3.5)) {
						t.Errorf("%s extended past backfill: %+v", record.MetricID, record.Period)
					}
				}
			}
			for _, step := range []string{"period", "week", "month"} {
				age := get(t, records, "A06", func(r dataset.Expected) bool {
					return r.Step == step && r.Period.To == f.manifest.Backfill.To &&
						len(r.Filters["view"]) == 0
				})
				if value(t, age) != "216000" {
					t.Errorf("%s historical age = %s, want 216000", step, value(t, age))
				}
			}
			queue := get(t, records, "A05", selectMetric("period", map[string][]string{"view": {"as_of"}}))
			if value(t, queue) != tt.wantQueue || queue.Period.To != f.manifest.AsOf {
				t.Errorf("as-of queue: %+v", queue)
			}
			age := get(t, records, "A06", func(r dataset.Expected) bool {
				return r.Step == "period" && reflect.DeepEqual(r.Filters["view"], []string{"as_of"})
			})
			if value(t, age) != tt.wantAge || age.Period.To != f.manifest.AsOf {
				t.Errorf("as-of age: %+v", age)
			}
			if tt.wantQueue == "0" {
				if age.State != stateNotApplicable || len(age.Cohort) != 0 || len(age.Intervals) != 0 {
					t.Errorf("completed MR entered as-of age: %+v", age)
				}
			} else {
				wantInterval := dataset.Interval{ObjectID: "mr", Kind: "ready", From: stamp(d(1)), To: f.manifest.AsOf, OriginalOffset: "Z"}
				if !reflect.DeepEqual(age.Intervals, []dataset.Interval{wantInterval}) {
					t.Errorf("as-of wait interval: got %+v, want %+v", age.Intervals, wantInterval)
				}
			}
			historicalReason := get(t, records, "A05", selectMetric("period", map[string][]string{"reason": {"no_reviewer"}}))
			asOfReason := get(t, records, "A05", selectMetric("period", map[string][]string{
				"view": {"as_of"}, "reason": {"awaiting_response"},
			}))
			if value(t, historicalReason) != "1" || value(t, asOfReason) != tt.wantQueue {
				t.Errorf("wait reason: as-of %+v, historical %+v", asOfReason, historicalReason)
			}
			assignment := get(t, records, "A10", selectMetric("period", map[string][]string{"view": {"as_of"}}))
			historical := get(t, records, "A10", selectMetric("period", nil))
			if value(t, assignment) != "0.000000" || value(t, historical) != "1.000000" {
				t.Errorf("reviewer assignment: as-of %+v, historical %+v", assignment, historical)
			}
		})
	}
}

func TestLoadedRejectsSourceBeyondTaskPeriod(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "gitlab")
	tasks, settings := f.inputs()
	tasks.Period.To = stamp(d(8))
	_, err := BuildLoaded([]string{f.write()}, tasks, settings)
	if err == nil || !strings.Contains(err.Error(), "source window differs from task model") {
		t.Fatalf("got %v, want source window mismatch", err)
	}
}

func TestLoadedV15CommentsFallback(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "github")
	f.reviewMR()
	mr := &f.facts.MergeRequests[0]
	mr.Draft, mr.ReviewMode = false, "comments"
	mr.Events[0].Kind = "comment"
	mr.Events[4].Kind = "comment"
	result := f.build()
	r := get(t, result.Records, "A07.p85", selectMetric("period", map[string][]string{"response_kind": {"external_response"}}))
	if value(t, r) != "345600" || !reflect.DeepEqual(r.Flags, []string{"open_fallback", "low_sample"}) {
		t.Fatalf("external comment fallback: %+v", r)
	}
}

func TestLoadedV28(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "gitlab")
	run := f.retryRun()
	f.bind("allowed", "ci_job", "", d(2))
	f.bind("allowed-1", "ci_attempt", "", d(2))
	run.Jobs = append(run.Jobs, ObservedJob{
		ID: "allowed", Configuration: "optional", Outcome: "failure", AllowFailure: ptr(true), AttemptsComplete: true,
		Attempts: []ObservedAttempt{{ID: "allowed-1", Number: 1, Outcome: "failure", FailureReason: "runner_system_failure", DurationSeconds: ptr(int64(0)), Reports: []ObservedReport{}}},
	})
	f.facts.Runs = []ObservedRun{run}
	result := f.build()
	for _, check := range []struct{ metric, value string }{
		{"I04.total_attempts", "4"}, {"I04.execution_seconds", "130"}, {"I04", "1"}, {"I05", "1.000000"}, {"I08", "0.333333"}, {"I09", "1.000000"}, {"I10", "1.000000"},
	} {
		r := get(t, result.Records, check.metric, selectMetric("period", nil))
		if value(t, r) != check.value {
			t.Errorf("%s = %s, want %s", check.metric, value(t, r), check.value)
		}
	}
	for _, reason := range []string{"unknown", "runner_system_failure"} {
		r := get(t, result.Records, "I07", selectMetric("period", map[string][]string{"native_reason": {reason}}))
		if value(t, r) != "1" {
			t.Errorf("I07 %s = %s", reason, value(t, r))
		}
	}
	run.Jobs[0].AttemptsComplete = false
	run.Jobs[0].Attempts = run.Jobs[0].Attempts[1:]
	for i, b := range f.manifest.Objects {
		if b.DatasetID == "lin-1" {
			f.manifest.Objects = append(f.manifest.Objects[:i], f.manifest.Objects[i+1:]...)
			break
		}
	}
	r := get(t, f.build().Records, "I04.seconds", selectMetric("period", nil))
	if r.State != "BOUNDED" || !reflect.DeepEqual(r.Conditions, []dataset.Condition{{Op: "ge", Value: "30"}}) {
		t.Fatalf("truncated history: %+v", r)
	}
}

func TestLoadedV28JenkinsWithoutExecutionManifest(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "jenkins")
	f.bind("build", "ci_run", "h1", d(2))
	f.facts.Runs = []ObservedRun{{
		ID: "build", Outcome: "success", FinishedAt: stamp(d(2).Add(time.Minute)), DurationSeconds: ptr(int64(60)), Jobs: []ObservedJob{},
		Reports: []ObservedReport{f.report("archived", "h1", "junit", junitControl)},
	}}
	result := f.build()
	getOnly := func(m string) dataset.Expected {
		return get(t, result.Records, m, selectMetric("period", nil))
	}
	if r := getOnly("I04.execution_seconds"); r.State != "BOUNDED" || r.Value != nil || r.Conditions[0].Value != "0" {
		t.Fatalf("Jenkins wall time became job time: %+v", r)
	}
	if r := getOnly("I03"); r.State != "UNKNOWN" {
		t.Fatalf("Jenkins I03: %+v", r)
	}
	if r := getOnly("I10"); value(t, r) != "0.000000" {
		t.Fatalf("Jenkins I10: %+v", r)
	}
	junit := get(t, result.Records, "I19", selectMetric("period", map[string][]string{"run": {"build"}, "measure": {"executions"}}))
	if junit.State != "BOUNDED" || junit.Conditions[0].Value != "1" {
		t.Fatalf("Jenkins JUnit without attempt attribution: %+v", junit)
	}
}

func TestLoadedV28CompletionWeek(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "gitlab")
	run := f.retryRun()
	run.FinishedAt = stamp(d(4))
	f.facts.Runs = []ObservedRun{run}
	result := f.build()
	for _, metric := range []string{"I01", "I03"} {
		at := func(from time.Time) func(dataset.Expected) bool {
			return func(r dataset.Expected) bool {
				return r.Step == "week" && r.Period.From == stamp(from) &&
					(metric != "I01" || reflect.DeepEqual(r.Filters["level"], []string{"run"}))
			}
		}
		if r := get(t, result.Records, metric, at(d0)); r.State != stateNotApplicable || r.Value != nil {
			t.Errorf("%s counted in creation week: %+v", metric, r)
		}
		if r := get(t, result.Records, metric, at(d(4))); r.State != stateAssessed || r.Value == nil {
			t.Errorf("%s missing from completion week: %+v", metric, r)
		}
	}
}

const junitControl = `<testsuites><testsuite name="unit" tests="1"><testcase classname="demo" name="a"/></testsuite></testsuites>`

func TestLoadedJUnitTotals(t *testing.T) {
	t.Parallel()
	report := parseReport([]byte(`<testsuites tests="1"><testsuite name="empty" tests="0"/></testsuites>`), "junit")
	if report.valid {
		t.Fatal("JUnit with contradictory totals was accepted")
	}
	if report := parseReport([]byte(`<testsuite name="empty" tests="0"/>`), "junit"); !report.valid || len(report.tests) != 0 {
		t.Fatalf("valid empty suite: %+v", report)
	}
}

func TestLoadedV40(t *testing.T) {
	t.Parallel()
	f := newSourceFixture(t, "github")
	run := f.retryRun()
	report := func(id, sha, body string) ObservedReport { return f.report(id, sha, "cobertura", body) }
	run.Jobs[0].Attempts[1].Reports = []ObservedReport{
		f.report("junit-linux", "h1", "junit", junitControl),
		f.report("duplicate", "h1", "junit", junitControl),
		report("coverage", "h1", `<coverage lines-covered="2" lines-valid="4" branches-covered="1" branches-valid="2"/>`),
		report("zero", "h1", `<coverage lines-covered="0" lines-valid="0"/>`),
		report("old", "h0", `<coverage lines-covered="4" lines-valid="4"/>`),
		report("bad", "h1", `<coverage lines-covered="6" lines-valid="4"/>`),
	}
	run.Jobs[1].Attempts[0].Reports = []ObservedReport{f.report("junit-windows", "h1", "junit", junitControl)}
	f.bind("empty", "ci_run", "h1", d(2))
	f.facts.Runs = []ObservedRun{run, {ID: "empty", Outcome: "success", FinishedAt: stamp(d(2)), JobsComplete: true, Jobs: []ObservedJob{}, Reports: []ObservedReport{}}}
	result := f.build()
	for _, check := range []struct{ metric, id, state, want string }{
		{"I25", "coverage", "ASSESSED", "0.500000"},
		{"I26", "coverage", "ASSESSED", "0.500000"},
		{"I25", "zero", "NOT_APPLICABLE", "null"},
		{"I25", "old", "NOT_EVALUATED", "null"},
		{"I25", "bad", "UNKNOWN", "null"},
	} {
		r := get(t, result.Records, check.metric, func(r dataset.Expected) bool { return reflect.DeepEqual(r.Filters["report"], []string{check.id}) })
		if r.State != check.state || value(t, r) != check.want {
			t.Errorf("%s %s: %+v", check.metric, check.id, r)
		}
	}
	for _, check := range []struct {
		filters map[string][]string
		want    string
	}{
		{map[string][]string{"run": {"run"}, "measure": {"distinct_cases"}}, "1"},
		{map[string][]string{"run": {"run"}, "measure": {"executions"}}, "2"},
		{map[string][]string{"run": {"run"}, "measure": {"executions"}, "suite": {"unit"}, "config": {"linux"}, "attempt": {"lin-2"}}, "1"},
	} {
		r := get(t, result.Records, "I19", selectMetric("period", check.filters))
		if value(t, r) != check.want {
			t.Errorf("I19 %v: %+v", check.filters, r)
		}
	}
	for _, metric := range []string{"I19", "I25", "I26"} {
		r := get(t, result.Records, metric, func(r dataset.Expected) bool { return reflect.DeepEqual(r.Filters["run"], []string{"empty"}) })
		if r.State != "NOT_EVALUATED" || r.Value != nil {
			t.Errorf("missing %s: %+v", metric, r)
		}
	}
	path := filepath.Join(f.dir, "coverage.xml")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	data[0] = '!'
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	tasks := &dataset.TaskFile{AsOf: f.manifest.AsOf, Period: f.manifest.Backfill}
	if _, err := BuildLoaded([]string{filepath.Join(f.dir, "manifest.json")}, tasks, m1(30)); err == nil || !strings.Contains(err.Error(), "SHA-256 mismatch") {
		t.Fatalf("altered coverage entered calculation: %v", err)
	}
}
