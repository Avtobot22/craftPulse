package app

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/adapter/jenkins"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk/contracttest"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

const (
	_jenkinsHost         = "jenkins.example"
	_jenkinsCollectToken = "jenkins-collect-fixture-secret"
	_jenkinsUserToken    = "jenkins-user-fixture-secret"
	_jenkinsAPIContext   = "/ci"
	_jenkinsCoverageXML  = `<coverage><packages/></coverage>`
)

//go:embed testdata/jenkins-build-api.json
var _jenkinsBuildAPI []byte

type jenkinsFixture struct {
	adapter   http.Handler
	details   map[string]json.RawMessage
	artifacts map[string][]byte
	finished  atomic.Bool
	pluginACL atomic.Bool
	failure   atomic.Int32
	userACL   atomic.Int32
	writes    atomic.Int32
	pages     atomic.Int32
}

func (f *jenkinsFixture) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		f.writes.Add(1)
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("X-Jenkins", "2.580.2")
	w.Header().Set("Content-Type", "application/json")
	login, token, _ := r.BasicAuth()
	route := strings.TrimPrefix(r.URL.Path, _jenkinsAPIContext)
	switch {
	case login == "alice" && token == _jenkinsUserToken:
		f.serveUser(w, r, route)
	case login == "collector" && token == _jenkinsCollectToken:
		f.serveCollector(w, r, route)
	default:
		w.WriteHeader(http.StatusUnauthorized)
	}
}

func (f *jenkinsFixture) serveUser(w http.ResponseWriter, r *http.Request, route string) {
	switch route {
	case "/whoAmI/api/json":
		_, _ = io.WriteString(w, `{"name":"alice","authenticated":true,"anonymous":false}`)
	case "/job/demo/api/json":
		if status := f.userACL.Load(); status != 0 {
			w.WriteHeader(int(status))
			return
		}
		_, _ = io.WriteString(w, `{"fullName":"demo"}`)
	case "/job/slow/api/json":
		<-r.Context().Done()
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (f *jenkinsFixture) serveCollector(w http.ResponseWriter, r *http.Request, route string) {
	phase := "running"
	if f.finished.Load() {
		phase = "finished"
	}
	switch route {
	case "/api/json":
		_, _ = io.WriteString(w, `{}`)
	case "/pluginManager/api/json":
		if f.pluginACL.Load() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, _ = io.WriteString(w, `{"plugins":[{"shortName":"git","version":"5.10.0"}]}`)
	case "/job/demo/api/json":
		f.serveBuildList(w, r, phase)
	case "/job/folder/job/demo/api/json":
		writeJenkinsBuildList(w, "folder/demo", 7, 7, []json.RawMessage{f.details["without_manifest"]})
	case "/job/demo/6/api/json":
		_, _ = w.Write(f.details[phase])
	case "/job/demo/7/api/json":
		_, _ = w.Write(f.details["retry_matrix"])
	case "/job/folder/job/demo/7/api/json":
		_, _ = w.Write(f.details["without_manifest"])
	case "/job/restricted/api/json":
		w.WriteHeader(http.StatusForbidden)
	default:
		name, ok := strings.CutPrefix(route, "/job/demo/7/artifact/")
		if data, found := f.artifacts[name]; ok && found {
			_, _ = w.Write(data)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}
}

func (f *jenkinsFixture) serveBuildList(w http.ResponseWriter, r *http.Request, phase string) {
	tree := r.URL.Query().Get("tree")
	switch status := f.failure.Load(); {
	case status > 0:
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(int(status))
		return
	case status == -1:
		<-r.Context().Done()
		return
	case status == -2 || status == -3:
		f.servePagedBuilds(w, tree, status == -3)
		return
	}
	rows := []json.RawMessage{f.details["retry_matrix"], f.details[phase]}
	if strings.HasSuffix(tree, "{0,1}") {
		rows = rows[:1]
	}
	writeJenkinsBuildList(w, "demo", 6, 7, rows)
}

func (f *jenkinsFixture) servePagedBuilds(w http.ResponseWriter, tree string, cut bool) {
	f.pages.Add(1)
	switch {
	case strings.HasSuffix(tree, "{0,100}"):
		rows := make([]json.RawMessage, 0, 100)
		for n := 107; n >= 8; n-- {
			row, _ := json.Marshal(map[string]any{"number": n, "timestamp": 1794909600000 + n, "duration": 10, "building": false, "result": "SUCCESS"})
			rows = append(rows, row)
		}
		writeJenkinsBuildList(w, "demo", 7, 107, rows)
	case strings.HasSuffix(tree, "{100,200}"):
		if cut {
			_, _ = io.WriteString(w, `{"allBuilds":[`)
			return
		}
		writeJenkinsBuildList(w, "demo", 7, 107, []json.RawMessage{f.details["retry_matrix"]})
	default:
		w.WriteHeader(http.StatusBadRequest)
	}
}

func writeJenkinsBuildList(w http.ResponseWriter, job string, first, last int, rows []json.RawMessage) {
	_ = json.NewEncoder(w).Encode(map[string]any{
		"fullName": job, "firstBuild": map[string]int{"number": first},
		"lastBuild": map[string]int{"number": last}, "allBuilds": rows,
	})
}

func newJenkinsFixture(t *testing.T) (gitLabTestEnv, *jenkinsFixture) {
	t.Helper()
	f := &jenkinsFixture{artifacts: map[string][]byte{
		envelope.ExecutionManifestName: jenkinsRetry(t, envelope.ExecutionManifestName),
		"reports/fast-a1/junit.xml":    jenkinsRetry(t, "files/reports/fast-a1/junit.xml"),
		"reports/fast-a2/junit.xml":    jenkinsRetry(t, "files/reports/fast-a2/junit.xml"),
		"reports/full-a1/junit.xml":    jenkinsRetry(t, "files/reports/full-a1/junit.xml"),
		"reports/fast-a2/coverage.xml": []byte(_jenkinsCoverageXML),
	}}
	require.NoError(t, json.Unmarshal(_jenkinsBuildAPI, &f.details))
	ca := newTestCA(t, "Jenkins fixtures")
	upstream := httptest.NewUnstartedServer(f)
	upstream.TLS, _ = ca.serverTLS(t, time.Now().Add(time.Hour), _jenkinsHost)
	upstream.StartTLS()
	t.Cleanup(upstream.Close)
	client := adaptersdk.NewSourceClient(adaptersdk.ClientConfig{
		RootCAs: ca.pool, Resolver: mapResolver{_jenkinsHost: _gitPublic},
		Connect: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, upstream.Listener.Addr().String())
		},
	})
	db := newAdapterDB(t, true)
	logs := &lockedBuffer{}
	handler, err := adaptersdk.NewHandler(adaptersdk.Options{
		Source: jenkins.New(client), Store: adaptersdk.NewStore(db.pool(t, "app"), adapterKeyring(t)),
		ServiceKeys: []string{_adapterKey}, Log: zerolog.New(logs), Probes: health.Probes{Ready: &health.Readiness{}}, SpoolDir: t.TempDir(),
	})
	require.NoError(t, err)
	f.adapter = handler
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	t.Cleanup(func() {
		assert.Zero(t, f.writes.Load())
		assert.NotContains(t, logs.String(), _jenkinsCollectToken)
		assert.NotContains(t, logs.String(), _jenkinsUserToken)
		assert.NotContains(t, logs.String(), base64.StdEncoding.EncodeToString([]byte("collector:"+_jenkinsCollectToken)))
		assert.NotContains(t, logs.String(), base64.StdEncoding.EncodeToString([]byte("alice:"+_jenkinsUserToken)))
	})
	scope := adaptersdk.ScopeRef{Kind: adaptersdk.ScopeRefKindCiProject, NativeScopeId: "demo"}
	area := adaptersdk.AccessItemAreaKindCiProject
	return gitLabTestEnv{logs: logs, target: contracttest.Target{
		BaseURL: srv.URL, ServiceKey: _adapterKey, Organization: uuid.NewString(), Connection: uuid.NewString(),
		Secret:   `{"login":"collector","token":"` + _jenkinsCollectToken + `","user_token_enabled":"true","plugins":"{\"git\":\"5.9.0\"}"}`,
		Probe:    adaptersdk.ProbeInput{BaseUrl: "https://JENKINS.example:443/ci/", Scopes: []adaptersdk.ScopeRef{scope}},
		Fetch:    adaptersdk.FetchInput{SchemaId: adaptersdk.FetchInputSchemaIdCiRuns, Scope: scope, Limit: 1, ObjectKeys: []adaptersdk.ObjectKey{}},
		Manifest: adaptersdk.ManifestInput{SchemaId: adaptersdk.ManifestInputSchemaIdCiRuns, Scope: scope, Limit: 1},
		CheckAccess: &adaptersdk.CheckAccessInput{UserId: uuid.New(), AccountNativeId: "alice", Items: []adaptersdk.AccessItem{
			{ItemKind: adaptersdk.AccessItemItemKindArea, AreaKind: &area, NativeId: "demo"},
		}},
	}}, f
}

func TestContract_JenkinsAdapter(t *testing.T) {
	t.Parallel()
	e, _ := newJenkinsFixture(t)
	contracttest.Run(t, e.target)
	assert.Contains(t, e.logs.String(), "Jenkins request")
}

func TestJenkinsBuildFilesAndRevisions(t *testing.T) {
	t.Parallel()
	e, f := newJenkinsFixture(t)
	probe := e.probe(t)
	assert.Equal(t, "https://jenkins.example/ci", probe.InstanceKey)
	assert.Equal(t, new("2.580.2"), probe.Version)
	assert.Equal(t, &map[string]string{"git": "5.10.0"}, probe.Plugins)
	assert.Equal(t, adaptersdk.CapabilityStateVerified, probe.Capabilities[0].State)

	in := e.target.Fetch
	p, result := e.fetch(t, in)
	running := jenkinsRunRecord(t, p, result)
	assert.Equal(t, "6", running.NativeId)
	assert.Equal(t, envelope.CiRunV2OutcomeRunning, jenkinsRun(t, running).Outcome)
	assert.Nil(t, jenkinsRun(t, running).FinishedAt)
	require.NotNil(t, p.Manifest.Selection.NextCursor)
	in.Cursor = new(adaptersdk.Cursor(*p.Manifest.Selection.NextCursor))

	p, result = e.fetch(t, in)
	retried := jenkinsRunRecord(t, p, result)
	run := jenkinsRun(t, retried)
	assert.Equal(t, "demo", retried.NativeNs)
	assert.Equal(t, "7", retried.NativeId)
	assert.Equal(t, _jenkinsSHA, run.Sha)
	assert.Equal(t, "refs/remotes/origin/main", run.RefName)
	assert.Equal(t, "UNSTABLE", run.NativeStatus)
	assert.Equal(t, new("linux"), run.RunnerClass)
	assert.Equal(t, new(int64(72000)), run.DurationMs)
	assert.Equal(t, 72*time.Second, run.FinishedAt.Sub(*run.StartedAt))
	assert.Equal(t, new(false), run.AttemptHistoryTruncated)
	assert.True(t, p.Manifest.Selection.End)
	require.Len(t, result.Records, len(f.artifacts)+1)
	for _, entry := range result.Records {
		if entry.Kind == "ci_run" {
			continue
		}
		rec, ok, err := p.Record(entry.No)
		require.NoError(t, err)
		require.True(t, ok)
		assert.Equal(t, "demo", rec.NativeNs)
		name := strings.TrimPrefix(rec.File.Path, "files/artifacts/7/")
		want, ok := f.artifacts[name]
		require.True(t, ok, name)
		hash := sha256.Sum256(want)
		assert.Equal(t, hex.EncodeToString(hash[:]), rec.File.Sha256)
	}

	in.Cursor = nil
	in.Scope.NativeScopeId = "folder/demo"
	other, out := e.fetch(t, in)
	sameNumber := jenkinsRunRecord(t, other, out)
	assert.Equal(t, retried.NativeId, sameNumber.NativeId)
	assert.NotEqual(t, retried.NativeNs, sameNumber.NativeNs)
	assert.Equal(t, "ABORTED", jenkinsRun(t, sameNumber).NativeStatus)
	assert.Equal(t, new(true), jenkinsRun(t, sameNumber).AttemptHistoryTruncated)

	f.finished.Store(true)
	in.Scope.NativeScopeId = "demo"
	in.Cursor = &adaptersdk.Cursor{ModifiedAt: *run.UpdatedAt, NativeId: "7"}
	done, out := e.fetch(t, in)
	completed := jenkinsRunRecord(t, done, out)
	assert.Equal(t, running.NativeId, completed.NativeId)
	assert.NotEqual(t, running.SourceRevision, completed.SourceRevision)
	assert.Equal(t, "SUCCESS", jenkinsRun(t, completed).NativeStatus)
}

func jenkinsRunRecord(t *testing.T, p *envelope.Package, result *envelope.Result) *envelope.Record {
	t.Helper()
	for _, r := range result.Records {
		if r.Kind == "ci_run" {
			rec, ok, err := p.Record(r.No)
			require.NoError(t, err)
			require.True(t, ok)
			return rec
		}
	}
	t.Fatal("ci_run record is missing")
	return nil
}

func jenkinsRun(t *testing.T, rec *envelope.Record) envelope.CiRunV2 {
	t.Helper()
	var b envelope.CiRunV2
	require.NoError(t, json.Unmarshal(rec.Payload, &b))
	return b
}

func TestJenkinsProbeMissingAndAccess(t *testing.T) {
	t.Parallel()
	e, f := newJenkinsFixture(t)
	f.pluginACL.Store(true)
	e.target.Probe.Scopes = []adaptersdk.ScopeRef{{Kind: adaptersdk.ScopeRefKindCiProject, NativeScopeId: "restricted"}}
	probe := e.probe(t)
	assert.Equal(t, &map[string]string{"git": "5.9.0"}, probe.Plugins)
	assert.Equal(t, adaptersdk.ScopeCheckStateMissing, probe.Scopes[0].State)
	assert.NotNil(t, probe.Scopes[0].ReasonCode)
	assert.Equal(t, adaptersdk.CapabilityStateMissing, probe.Capabilities[0].State)

	in := *e.target.CheckAccess
	userSecret := `{"login":"alice","token":"` + _jenkinsUserToken + `"}`
	status, body := e.call(t, http.MethodPut, "credentials", adaptersdk.CredentialsInput{
		Purpose: adaptersdk.CredentialsInputPurposeUserToken, UserId: &in.UserId, Secret: &userSecret,
	})
	require.Equal(t, http.StatusNoContent, status, string(body))

	check := func(want adaptersdk.AccessDecisionDecision) {
		t.Helper()
		start := time.Now()
		status, body := e.call(t, http.MethodPost, "check-access", in)
		require.Equal(t, http.StatusOK, status, string(body))
		var out adaptersdk.CheckAccessResult
		require.NoError(t, json.Unmarshal(body, &out))
		require.Len(t, out.Decisions, 1)
		assert.Equal(t, adaptersdk.CheckAccessResultModeUserToken, out.Mode)
		assert.Equal(t, new(60), out.MaxAgeSeconds)
		assert.False(t, out.Decisions[0].CheckedAt.Before(start))
		assert.False(t, out.CheckedAt.Before(out.Decisions[0].CheckedAt))
		assert.Equal(t, want, out.Decisions[0].Decision)
	}

	check(adaptersdk.AccessDecisionDecisionAllowed)
	f.userACL.Store(http.StatusForbidden)
	check(adaptersdk.AccessDecisionDecisionDenied)
	f.userACL.Store(http.StatusNotFound)
	check(adaptersdk.AccessDecisionDecisionDenied)
	f.userACL.Store(http.StatusInternalServerError)
	check(adaptersdk.AccessDecisionDecisionUnknown)
	f.userACL.Store(0)
	in.AccountNativeId = "different"
	check(adaptersdk.AccessDecisionDecisionUnknown)
	in.AccountNativeId = "alice"
	in.Items[0].NativeId = "slow"
	start := time.Now()
	check(adaptersdk.AccessDecisionDecisionUnknown)
	assert.Less(t, time.Since(start), 3*time.Second)
	in.Items[0].NativeId = "demo"
	e.target.Secret = strings.Replace(e.target.Secret, "true", "false", 1)
	assert.Nil(t, e.probe(t).AccessMode)
	check(adaptersdk.AccessDecisionDecisionUnknown)
}

func TestJenkinsAccessBatchPreservesCompletedDecisions(t *testing.T) {
	t.Parallel()
	e, _ := newJenkinsFixture(t)
	e.probe(t)

	in := *e.target.CheckAccess
	userSecret := `{"login":"alice","token":"` + _jenkinsUserToken + `"}`
	status, body := e.call(t, http.MethodPut, "credentials", adaptersdk.CredentialsInput{
		Purpose: adaptersdk.CredentialsInputPurposeUserToken, UserId: &in.UserId, Secret: &userSecret,
	})
	require.Equal(t, http.StatusNoContent, status, string(body))

	item := in.Items[0]
	in.Items = make([]adaptersdk.AccessItem, 200)
	for i := range in.Items {
		in.Items[i] = item
		in.Items[i].NativeId = "demo"
	}
	in.Items[1].NativeId = "missing"
	in.Items[2].NativeId = "slow"
	status, body = e.call(t, http.MethodPost, "check-access", in)
	require.Equal(t, http.StatusOK, status, string(body))
	var out adaptersdk.CheckAccessResult
	require.NoError(t, json.Unmarshal(body, &out))
	require.Len(t, out.Decisions, len(in.Items))
	assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, out.Decisions[0].Decision)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, out.Decisions[1].Decision)
	for _, d := range out.Decisions[2:] {
		assert.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, d.Decision)
		assert.Equal(t, new("jenkins_access_timeout"), d.ReasonCode)
	}
}

func TestJenkinsBuildPagesAndErrors(t *testing.T) {
	t.Parallel()
	e, f := newJenkinsFixture(t)
	e.probe(t)
	f.failure.Store(-2)
	in := e.target.Manifest
	in.Limit = 2
	in.Period.From = new(time.UnixMilli(1794909600000).UTC())
	status, body := e.call(t, http.MethodPost, "manifest", in)
	require.Equal(t, http.StatusOK, status, string(body))
	var p adaptersdk.ManifestPage
	require.NoError(t, json.Unmarshal(body, &p))
	require.Len(t, p.Items, 2)
	require.NotNil(t, p.NextCursor)
	assert.EqualValues(t, 2, f.pages.Load())
	assert.Equal(t, "demo", p.Items[0].NativeNs)
	assert.Equal(t, "8", p.Items[0].NativeId)
	in.Cursor = p.NextCursor
	status, body = e.call(t, http.MethodPost, "manifest", in)
	require.Equal(t, http.StatusOK, status, string(body))
	require.NoError(t, json.Unmarshal(body, &p))
	assert.Equal(t, "10", p.Items[0].NativeId)

	tests := []struct {
		failure int32
		code    adaptersdk.AdapterErrorCode
	}{
		{http.StatusUnauthorized, adaptersdk.AdapterErrorCodeAuth},
		{http.StatusForbidden, adaptersdk.AdapterErrorCodePermissionMissing},
		{http.StatusTooManyRequests, adaptersdk.AdapterErrorCodeRateLimited},
		{http.StatusBadGateway, adaptersdk.AdapterErrorCodeUnavailable},
		{-3, adaptersdk.AdapterErrorCodeUnavailable},
		{-1, adaptersdk.AdapterErrorCodeTimeout},
	}
	for _, tc := range tests {
		t.Run(strconv.Itoa(int(tc.failure)), func(t *testing.T) {
			f.failure.Store(tc.failure)
			status, body := e.call(t, http.MethodPost, "fetch", e.target.Fetch)
			require.GreaterOrEqual(t, status, 400)
			var got adaptersdk.AdapterError
			require.NoError(t, json.Unmarshal(body, &got))
			assert.Equal(t, tc.code, got.Code)
			if tc.code == adaptersdk.AdapterErrorCodeRateLimited {
				assert.NotNil(t, got.RetryAt)
			}
		})
	}
}
