package app

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk/contracttest"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

// These snapshots model the documented API and MVP-09-T01 simulation.
//
//go:embed testdata/github/actions.json
var githubActionsResponses []byte

type githubCIFixture struct {
	listing     http.HandlerFunc
	commitPulls http.HandlerFunc
	branchPulls http.HandlerFunc
	responses   map[string]json.RawMessage
	zip         []byte
	rerun       atomic.Bool
	cut         atomic.Int32
}

func (f *githubCIFixture) serve(w http.ResponseWriter, r *http.Request) bool {
	const runs = "/repos/demo/project-7/actions/runs"
	path := r.URL.Path
	if path == "/repos/demo/project-7/pulls" && r.URL.Query().Has("head") {
		if f.branchPulls == nil {
			_, _ = io.WriteString(w, "[]")
		} else {
			f.branchPulls(w, r)
		}
		return true
	}
	if strings.HasPrefix(path, "/repos/demo/project-7/commits/") && f.commitPulls != nil {
		f.commitPulls(w, r)
		return true
	}
	switch path {
	case "/repos/demo/project-7/actions/artifacts/902/zip":
		http.Redirect(w, r, "https://api.github.com/signed-report.zip?sig=fixture", http.StatusFound)
		return true
	case "/repos/demo/project-7/actions/artifacts/904/zip":
		w.WriteHeader(http.StatusGone)
		return true
	}
	if !strings.HasPrefix(path, runs) {
		return false
	}
	if path == runs && f.listing != nil {
		f.listing(w, r)
		return true
	}
	query := r.URL.Query()
	if query.Has("created") {
		w.WriteHeader(http.StatusBadRequest)
		return true
	}
	key := path
	if page := query.Get("page"); page != "" {
		key += "?page=" + page
	}
	if f.cut.Load() == 1 && key == runs+"/500/attempts/1/jobs?page=2" {
		w.WriteHeader(http.StatusNotFound)
		return true
	}
	if f.rerun.Load() {
		separator := "?"
		if query.Has("page") {
			separator = "&"
		}
		if rerun := f.responses[key+separator+"rerun"]; rerun != nil {
			_, _ = w.Write(rerun)
			return true
		}
	}
	if f.responses[key+"?page=2"] != nil && (f.cut.Load() != 2 || key != runs+"/500/attempts/1/jobs") {
		alias := strings.Replace(path, "/repos/demo/project-7", "/repositories/7", 1)
		w.Header().Set("Link", "<https://api.github.com"+alias+"?page=2>; rel=\"next\"")
	}
	if body := f.responses[key]; body != nil {
		_, _ = w.Write(body)
		return true
	}
	w.WriteHeader(http.StatusNotFound)
	return true
}

func newGitHubCIEnv(t *testing.T) (gitLabTestEnv, *githubCIFixture) {
	t.Helper()
	f := &githubCIFixture{}
	require.NoError(t, json.Unmarshal(githubActionsResponses, &f.responses))
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for _, file := range [][2]string{{"test/linux/junit.xml", _ciJUnit}, {"test/linux/coverage.xml", _ciCoverage}, {"metadata.txt", "ignored"}} {
		w, err := z.Create(file[0])
		require.NoError(t, err)
		_, err = io.WriteString(w, file[1])
		require.NoError(t, err)
	}
	require.NoError(t, z.Close())
	f.zip = buf.Bytes()
	e, _ := newGitHubEnv(t, &githubFixture{ci: f})
	e.target.Fetch.SchemaId = adaptersdk.FetchInputSchemaIdCiRuns
	e.target.Manifest.SchemaId = adaptersdk.ManifestInputSchemaIdCiRuns
	return e, f
}

func TestContract_GitHubAdapterCI(t *testing.T) {
	t.Parallel()
	e, f := newGitHubCIEnv(t)
	f.rerun.Store(true)
	contracttest.Run(t, e.target)
}

func TestGitHubAdapterCIResumesListing(t *testing.T) {
	t.Parallel()
	e, f := newGitHubCIEnv(t)
	updates := make(map[int]string)
	for _, id := range []int{500, 501} {
		var run struct {
			UpdatedAt string `json:"updated_at"`
		}
		require.NoError(t, json.Unmarshal(f.responses["/repos/demo/project-7/actions/runs/"+strconv.Itoa(id)], &run))
		updates[id] = run.UpdatedAt
	}
	var calls atomic.Int32
	f.listing = func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		page = max(1, page)
		calls.Add(1)
		// After page four a new run shifts page five onto the last ID already read.
		ids := []int{505, 504, 503, 502, 502, 501, 500}
		total := 6
		if page >= 5 {
			total++
		}
		if page < len(ids) {
			w.Header().Set("Link", fmt.Sprintf("<https://api.github.com/repositories/7/actions/runs?page=%d>; rel=\"next\"", page+1))
		}
		runID := ids[page-1]
		updated := "2026-11-25T10:00:00Z"
		if at, ok := updates[runID]; ok {
			updated = at
		}
		_, _ = fmt.Fprintf(w, `{"total_count":%d,"workflow_runs":[{"id":%d,"updated_at":%q}]}`, total, runID, updated)
	}
	e.probe(t)
	in := e.target.Fetch
	status, body := e.call(t, http.MethodPost, "fetch", in)
	require.Equal(t, http.StatusServiceUnavailable, status, string(body))
	require.Contains(t, string(body), `"preparing"`)
	require.EqualValues(t, 4, calls.Load())
	pkg, _ := e.fetch(t, in)
	cursor := pkg.Manifest.Selection.NextCursor
	require.NotNil(t, cursor)
	require.Equal(t, "500", cursor.NativeId)
	require.EqualValues(t, 7, calls.Load())
	in.Cursor = &adaptersdk.Cursor{NativeId: cursor.NativeId, ModifiedAt: cursor.ModifiedAt}
	pkg, _ = e.fetch(t, in)
	require.Equal(t, "501", pkg.Manifest.Selection.NextCursor.NativeId)
	require.EqualValues(t, 7, calls.Load())
}

func TestGitHubAdapterCIRerunAndReports(t *testing.T) {
	t.Parallel()
	e, f := newGitHubCIEnv(t)
	e.probe(t)
	in := e.target.Fetch
	before, firstResult := e.fetch(t, in)
	original := ciRecords(t, before, firstResult)
	require.NotNil(t, before.Manifest.Selection.NextCursor)
	require.Equal(t, "500", before.Manifest.Selection.NextCursor.NativeId)

	f.rerun.Store(true)
	from := time.Date(2026, 11, 24, 0, 0, 0, 0, time.UTC)
	in.Period.From = &from // Excludes creation of run 500.
	in.Cursor = &adaptersdk.Cursor{ModifiedAt: from.Add(-10 * time.Minute)}
	pkg, result := e.fetch(t, in)
	require.True(t, pkg.Manifest.Selection.End)
	require.Empty(t, pkg.Manifest.Selection.Truncated)
	records := ciRecords(t, pkg, result)
	require.Len(t, records, 11)
	first := decodeGitLabCIAttempt(t, records["ci_attempt/1/701"])
	second := decodeGitLabCIAttempt(t, records["ci_attempt/2/703"])
	windows := decodeGitLabCIAttempt(t, records["ci_attempt/1/702"])
	require.Equal(t, []int{1, 2, 1}, []int{first.AttemptNo, second.AttemptNo, windows.AttemptNo})
	require.Equal(t, []int{60, 30, 40}, []int{*first.DurationS, *second.DurationS, *windows.DurationS})
	require.Equal(t, "test", first.JobKey)
	assert.Equal(t, first.JobKey, windows.JobKey)
	assert.Equal(t, first.ConfigFingerprint, second.ConfigFingerprint)
	assert.NotEqual(t, first.ConfigFingerprint, windows.ConfigFingerprint)
	assert.Equal(t, original["ci_attempt/1/701"].SourceRevision, records["ci_attempt/1/701"].SourceRevision)
	assert.Equal(t, "completed", first.NativeStatus)
	require.NotNil(t, first.NativeConclusion)
	assert.Equal(t, "failure", *first.NativeConclusion)
	assert.Equal(t, envelope.CiAttemptV2OutcomeFailed, first.Outcome)
	assert.Equal(t, envelope.CiAttemptV2OutcomeSuccess, second.Outcome)
	require.Equal(t, ptr("linux"), first.RunnerClass)
	require.NotNil(t, first.RunnerLabels)
	assert.Equal(t, []string{"ubuntu-latest"}, *first.RunnerLabels)
	require.NotNil(t, first.CreatedAt)
	require.NotNil(t, first.StartedAt)
	require.NotNil(t, first.FinishedAt)
	assert.Equal(t, "2026-10-05T10:00:00Z", first.CreatedAt.Format(time.RFC3339))
	assert.Equal(t, "2026-10-05T10:00:00Z", first.StartedAt.Format(time.RFC3339))
	assert.Equal(t, "2026-10-05T10:01:00Z", first.FinishedAt.Format(time.RFC3339))
	assert.Nil(t, first.AllowFailure)
	require.NotNil(t, first.ArtifactStatus)
	assert.Equal(t, envelope.CiAttemptV2ArtifactStatusExpired, *first.ArtifactStatus)

	run := decodeGitLabCIRun(t, records["ci_run/500"])
	require.NotNil(t, run.CreatedAt)
	require.NotNil(t, run.StartedAt)
	assert.Equal(t, "2026-10-05T10:00:00Z", run.CreatedAt.Format(time.RFC3339))
	assert.Equal(t, "2026-11-25T11:00:00Z", run.StartedAt.Format(time.RFC3339))
	require.NotNil(t, run.AllowFailureSemantics)
	assert.False(t, *run.AllowFailureSemantics)
	require.NotNil(t, run.RunAttempt)
	assert.Equal(t, 2, *run.RunAttempt)
	require.NotNil(t, run.WorkflowNativeId)
	assert.Equal(t, "650", *run.WorkflowNativeId)
	require.NotNil(t, run.MrNativeId)
	assert.Equal(t, "5018", *run.MrNativeId)
	require.NotNil(t, run.FinishedAt)
	assert.Equal(t, "2026-11-25T11:00:30Z", run.FinishedAt.Format(time.RFC3339))

	for n, conclusion := range []string{"timed_out", "cancelled", "skipped", "neutral", "action_required"} {
		job := decodeGitLabCIAttempt(t, records["ci_attempt/1/"+strconv.Itoa(704+n)])
		require.NotNil(t, job.NativeConclusion)
		assert.Equal(t, conclusion, *job.NativeConclusion)
	}
	verifyGitHubReport(t, records, "junit", "0/junit.xml", _ciJUnit)
	verifyGitHubReport(t, records, "coverage", "1/coverage.xml", _ciCoverage)
	repeat, repeatResult := e.fetch(t, in)
	repeated := ciRecords(t, repeat, repeatResult)
	require.Len(t, repeated, len(records))
	for key, rec := range records {
		assert.Equal(t, rec.SourceRevision, repeated[key].SourceRevision, key)
	}
	require.Equal(t, []string{"501", "500"}, ciManifestIDs(t, e))
	e.target.Manifest.Period = in.Period
	require.Equal(t, []string{"500"}, ciManifestIDs(t, e))

	in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "501"}}
	in.Cursor = nil
	keyed, keyResult := e.fetch(t, in)
	job := decodeGitLabCIAttempt(t, ciRecords(t, keyed, keyResult)["ci_attempt/1/709"])
	require.NotNil(t, job.ArtifactStatus)
	assert.Equal(t, envelope.CiAttemptV2ArtifactStatusExpired, *job.ArtifactStatus)
}

func verifyGitHubReport(t *testing.T, records map[string]*envelope.Record, kind, path, content string) {
	t.Helper()
	rec, ok := records["report_file/"+kind+":files/reports/902/"+path]
	require.True(t, ok)
	require.NotNil(t, rec.File)
	sum := sha256.Sum256([]byte(content))
	assert.Equal(t, hex.EncodeToString(sum[:]), rec.File.Sha256)
	var payload envelope.ReportFileV1
	require.NoError(t, json.Unmarshal(rec.Payload, &payload))
	require.NotNil(t, payload.RunAttempt)
	assert.Equal(t, 2, *payload.RunAttempt)
	require.NotNil(t, payload.RunNativeId)
	assert.Equal(t, "500", *payload.RunNativeId)
	require.NotNil(t, payload.AttemptNativeId)
	assert.Equal(t, "2/703", *payload.AttemptNativeId)
	require.NotNil(t, payload.Sha)
	assert.Equal(t, "0123456789abcdef0123456789abcdef01234567", *payload.Sha)
}

func TestGitHubAdapterCITruncatedJobs(t *testing.T) {
	t.Parallel()
	e, f := newGitHubCIEnv(t)
	e.probe(t)
	for i, scenario := range []string{"missing page", "missing next link"} {
		t.Run(scenario, func(t *testing.T) {
			f.cut.Store(int32(i + 1))
			pkg, result := e.fetch(t, e.target.Fetch)
			assert.Equal(t, []envelope.TruncatedHistory{{RecordKind: envelope.TruncatedHistoryRecordKindCiRun, NativeId: "500"}}, pkg.Manifest.Selection.Truncated)
			records := ciRecords(t, pkg, result)
			assert.Contains(t, records, "ci_attempt/1/701")
			assert.NotContains(t, records, "ci_attempt/1/704")
			run := decodeGitLabCIRun(t, records["ci_run/500"])
			require.NotNil(t, run.AttemptHistoryTruncated)
			assert.True(t, *run.AttemptHistoryTruncated)
			assert.Nil(t, run.FinishedAt)
		})
	}
}

func TestGitHubAdapterCIRejectsMismatchedHead(t *testing.T) {
	t.Parallel()
	const attemptPath = "/repos/demo/project-7/actions/runs/500/attempts/2"
	for _, where := range []string{"attempt", "job"} {
		t.Run(where, func(t *testing.T) {
			e, f := newGitHubCIEnv(t)
			f.rerun.Store(true)
			otherHead := json.RawMessage(`"` + strings.Repeat("f", 40) + `"`)
			if where == "attempt" {
				var detail map[string]json.RawMessage
				require.NoError(t, json.Unmarshal(f.responses[attemptPath], &detail))
				detail["head_sha"] = otherHead
				raw, err := json.Marshal(detail)
				require.NoError(t, err)
				f.responses[attemptPath] = raw
			} else {
				var list struct {
					Jobs  []map[string]json.RawMessage `json:"jobs"`
					Total int                          `json:"total_count"`
				}
				path := attemptPath + "/jobs"
				require.NoError(t, json.Unmarshal(f.responses[path], &list))
				require.Len(t, list.Jobs, 1)
				list.Jobs[0]["head_sha"] = otherHead
				raw, err := json.Marshal(list)
				require.NoError(t, err)
				f.responses[path] = raw
			}
			e.probe(t)
			in := e.target.Fetch
			in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "500"}}
			pkg, result := e.fetch(t, in)
			records := ciRecords(t, pkg, result)
			run := decodeGitLabCIRun(t, records["ci_run/500"])
			assert.Equal(t, "0123456789abcdef0123456789abcdef01234567", run.Sha)
			assert.Equal(t, new(2), run.RunAttempt)
			assert.Nil(t, run.FinishedAt)
			assert.Equal(t, new(true), run.AttemptHistoryTruncated)
			assert.Contains(t, records, "ci_attempt/1/701")
			assert.NotContains(t, records, "ci_attempt/2/703")
			report, present := records["report_file/junit:files/reports/902/0/junit.xml"]
			if where == "attempt" {
				assert.False(t, present)
			} else {
				require.True(t, present)
				var payload envelope.ReportFileV1
				require.NoError(t, json.Unmarshal(report.Payload, &payload))
				assert.Nil(t, payload.AttemptNativeId)
				assert.Equal(t, new(2), payload.RunAttempt)
				assert.Equal(t, &run.Sha, payload.Sha)
			}
		})
	}
}

func TestGitHubAdapterCIInvertedJobTimes(t *testing.T) {
	t.Parallel()
	for _, conclusion := range []string{"skipped", "cancelled", "success", "failure"} {
		t.Run(conclusion, func(t *testing.T) {
			t.Parallel()
			e, f := newGitHubCIEnv(t)
			const path = "/repos/demo/project-7/actions/runs/500/attempts/1/jobs?page=2"
			var list struct {
				Jobs  []map[string]json.RawMessage `json:"jobs"`
				Total int                          `json:"total_count"`
			}
			require.NoError(t, json.Unmarshal(f.responses[path], &list))
			require.Len(t, list.Jobs, 5)
			job := list.Jobs[2]
			require.JSONEq(t, "706", string(job["id"]))
			job["conclusion"] = json.RawMessage(strconv.Quote(conclusion))
			job["started_at"] = json.RawMessage(`"2026-10-05T10:00:31Z"`)
			job["completed_at"] = json.RawMessage(`"2026-10-05T10:00:30Z"`)
			raw, err := json.Marshal(list)
			require.NoError(t, err)
			f.responses[path] = raw

			e.probe(t)
			in := e.target.Fetch
			in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "500"}}
			pkg, result := e.fetch(t, in)
			records := ciRecords(t, pkg, result)
			run := decodeGitLabCIRun(t, records["ci_run/500"])
			if conclusion == "success" || conclusion == "failure" {
				assert.Equal(t, new(true), run.AttemptHistoryTruncated)
				assert.NotEmpty(t, pkg.Manifest.Selection.Truncated)
				assert.NotContains(t, records, "ci_attempt/1/706")
				return
			}
			assert.Empty(t, pkg.Manifest.Selection.Truncated)
			assert.Nil(t, run.AttemptHistoryTruncated)
			assert.Contains(t, records, "ci_attempt/1/708")
			require.Contains(t, records, "ci_attempt/1/706")
			got := decodeGitLabCIAttempt(t, records["ci_attempt/1/706"])
			expected := envelope.CiAttemptV2OutcomeSkipped
			if conclusion == "cancelled" {
				expected = envelope.CiAttemptV2OutcomeCanceled
			}
			assert.Equal(t, expected, got.Outcome)
			assert.Equal(t, new(conclusion), got.NativeConclusion)
			assert.Nil(t, got.StartedAt)
			assert.Nil(t, got.FinishedAt)
			assert.Nil(t, got.DurationS)
			assert.Nil(t, got.DurationSeconds)
		})
	}
}

func TestGitHubAdapterCIBatchesRuns(t *testing.T) {
	t.Parallel()
	e, f := newGitHubCIEnv(t)
	for _, id := range []string{"500", "501"} {
		f.responses["/repos/demo/project-7/actions/runs/"+id+"/artifacts"] = json.RawMessage(`{"total_count":0,"artifacts":[]}`)
	}
	e.probe(t)
	in := e.target.Fetch
	in.Limit = 100
	pkg, result := e.fetch(t, in)
	records := ciRecords(t, pkg, result)
	require.Contains(t, records, "ci_run/500")
	require.Contains(t, records, "ci_run/501")
	require.True(t, pkg.Manifest.Selection.End)
	require.Nil(t, pkg.Manifest.Selection.NextCursor)

	// A batch of explicitly requested objects is ordered and paginated.
	in.ObjectKeys = []adaptersdk.ObjectKey{
		{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "501"},
		{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "500"},
	}
	in.Limit = 1
	first, _ := e.fetch(t, in)
	next := first.Manifest.Selection.NextCursor
	require.NotNil(t, next)
	require.Equal(t, "500", next.NativeId)
	in.Cursor = &adaptersdk.Cursor{NativeId: next.NativeId, ModifiedAt: next.ModifiedAt}
	second, result := e.fetch(t, in)
	require.True(t, second.Manifest.Selection.End)
	records = ciRecords(t, second, result)
	require.Contains(t, records, "ci_run/501")
	require.NotContains(t, records, "ci_run/500")
}

func TestGitHubAdapterCICommitPull(t *testing.T) {
	t.Parallel()
	const sha = "0123456789abcdef0123456789abcdef01234567"
	const runPath = "/repos/demo/project-7/actions/runs/500"
	const endpoint = "/repos/demo/project-7/commits/" + sha + "/pulls"
	const match = `{"id":5018,"number":18,"base":{"repo":{"id":7}},"head":{"repo":{"id":7},"ref":"topic","sha":"` + sha + `"}}`
	historical := strings.Replace(strings.Replace(match, sha, strings.Repeat("a", 40), 1), `"number":18`, `"created_at":"2026-10-01T00:00:00Z"`, 1)
	const another = `{"id":5020,"base":{"repo":{"id":7}},"head":{"repo":{"id":7},"ref":"topic"}}`
	for _, tc := range []struct {
		name, event, first, second, branch string
		direct                             bool
		calls                              int32
		want                               string
	}{
		{name: "branch history", event: "pull_request", calls: 1, branch: historical, want: "5018"},
		{name: "ambiguous branch", event: "pull_request", calls: 1, branch: historical + "," + strings.Replace(historical, "5018", "5019", 1)},
		{name: "branch reused", event: "pull_request", calls: 1, branch: strings.Replace(historical, "2026-10-01", "2026-10-09", 1)},
		{name: "branch without date", event: "pull_request", calls: 1, branch: match},
		{name: "empty array", event: "pull_request", first: match, calls: 1, want: "5018"},
		{name: "moved head", event: "pull_request", first: strings.Replace(match, sha, strings.Repeat("a", 40), 1), calls: 1, want: "5018"},
		{name: "opened later", event: "pull_request", first: strings.Replace(match, `"number":18`, `"created_at":"2026-10-06T00:00:00Z"`, 1), calls: 1},
		{name: "closed earlier", event: "pull_request", first: strings.Replace(match, `"number":18`, `"closed_at":"2026-10-04T00:00:00Z"`, 1), calls: 1},
		{name: "another branch", event: "pull_request", first: strings.Replace(match, "topic", "other", 1), calls: 1},
		{name: "different base", event: "pull_request", first: strings.Replace(match, `"id":7`, `"id":8`, 1), calls: 1},
		{name: "different fork", event: "pull_request", first: strings.Replace(match, `"id":7},"ref"`, `"id":8},"ref"`, 1), calls: 1},
		{name: "two pages ambiguous", event: "pull_request", first: match, second: another, calls: 2},
		{name: "explicit wins", event: "pull_request", direct: true, want: "5018"},
		{name: "not visible", event: "pull_request", first: "missing", calls: 1},
		{name: "push", event: "push"},
		{name: "schedule", event: "schedule"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e, f := newGitHubCIEnv(t)
			var body map[string]json.RawMessage
			require.NoError(t, json.Unmarshal(f.responses[runPath], &body))
			if !tc.direct {
				body["pull_requests"] = json.RawMessage("[]")
			}
			body["event"] = json.RawMessage(strconv.Quote(tc.event))
			body["head_repository"] = json.RawMessage(`{"id":7}`)
			raw, err := json.Marshal(body)
			require.NoError(t, err)
			f.responses[runPath] = raw
			var calls atomic.Int32
			f.branchPulls = func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "demo:topic", r.URL.Query().Get("head"))
				assert.Equal(t, "all", r.URL.Query().Get("state"))
				_, _ = io.WriteString(w, "["+tc.branch+"]")
			}
			f.commitPulls = func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				assert.Equal(t, endpoint, r.URL.Path)
				if tc.first == "missing" {
					w.WriteHeader(http.StatusNotFound)
					return
				}
				data := tc.first
				if r.URL.Query().Get("page") == "2" {
					data = tc.second
				} else if tc.second != "" {
					w.Header().Set("Link", "<https://api.github.com"+endpoint+`?page=2>; rel="next"`)
				}
				_, _ = io.WriteString(w, "["+data+"]")
			}
			e.probe(t)
			in := e.target.Fetch
			in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: "500"}}
			pkg, result := e.fetch(t, in)
			records := ciRecords(t, pkg, result)
			run := decodeGitLabCIRun(t, records["ci_run/500"])
			assert.Equal(t, tc.calls, calls.Load())
			if tc.want == "" {
				assert.Nil(t, run.MrNativeId)
			} else {
				assert.Equal(t, &tc.want, run.MrNativeId)
			}
			assert.Contains(t, records, "ci_attempt/1/701")
		})
	}
}
