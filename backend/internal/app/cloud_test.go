package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	changerepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/change"
	docsrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/docs"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/calc"
	analyzer "github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestCloudProjectSetup(t *testing.T) {
	e := newIdentityEnv(t)
	ctx := t.Context()
	store := newCloudRepo(e.app)
	require.NoError(t, store.Tick(ctx, e.orgID))
	path := "/api/v1/projects/" + e.project.String() + "/check-execution"
	get := func() string {
		rec := e.call(t, e.lead, "", http.MethodGet, path, nil, nil)
		require.Equal(t, 200, rec.Code, rec.Body.String())
		return rec.Body.String()
	}
	post := func(action string) string {
		rec := e.call(t, e.lead, "", http.MethodPost, path, http.Header{"Origin": {_site}, "Content-Type": {"application/json"}}, []byte(`{"action":"`+action+`"}`))
		require.Equal(t, 200, rec.Code, rec.Body.String())
		return rec.Body.String()
	}
	require.Contains(t, get(), `"mode":"cloud"`)
	require.Contains(t, post("run"), `"pending":true`)
	src, err := store.Due(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, e.project, src.Project)
	rev := entity.CloudRevision{SHA: strings.Repeat("a", 40), Kind: "default", Ref: "main"}
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{rev}, ""))
	job, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, "manual", job.Reason)
	w := cloudWorker{pool: e.app, repo: store, orgs: e.orgs, catalog: e.catalog}
	tree := analyzer.Tree{"services/billing/go.mod": []byte("module test"), "services/billing/docs/guide.md": []byte("# Start"), "other/go.mod": []byte("module example"), "legacy/go.mod": []byte("module ignored")}
	tree["README.md"] = []byte("# Project")
	tasks, err := w.prepare(ctx, job, tree)
	require.NoError(t, err)
	require.NotEmpty(t, tasks)
	inventory := func() map[string]string {
		t.Helper()
		catalog := docsrepo.NewRepo(e.app)
		paths := map[string]string{}
		require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(ctx, e.orgID, func(ctx context.Context) error {
			docs, err := catalog.GitInventory(ctx, e.orgID, job.Area, 1<<60)
			if err != nil {
				return err
			}
			for _, d := range docs {
				paths[d.Path] = d.VersionRef
			}
			return nil
		}))
		return paths
	}
	expected := map[string]string{"README.md": job.SHA, "services/billing/docs/guide.md": job.SHA}
	require.Equal(t, expected, inventory())
	require.Contains(t, get(), "services/billing/docs")
	require.Contains(t, get(), "other")
	require.NotContains(t, get(), "legacy")
	require.NotContains(t, post("review"), "services/billing/docs")
	_, err = w.prepare(ctx, job, tree)
	require.NoError(t, err)
	require.NotContains(t, get(), "services/billing/docs")
	for i := range w.catalog.Profiles {
		if w.catalog.Profiles[i].ID == "go-default" {
			w.catalog.Profiles[i].RulesHash = []byte(strings.Repeat("x", 32))
		}
	}
	for range 2 {
		_, err = w.prepare(ctx, job, tree)
		require.NoError(t, err)
	}
	var versions int
	require.NoError(t, e.owner.QueryRow(ctx, `SELECT count(*) FROM change.profile_version WHERE project_id=$1`, e.project.String()).Scan(&versions))
	require.Equal(t, 2, versions, "refresh the pinned rules only once")
	require.NoError(t, store.Finish(ctx, job, []string{"go-default"}, nil, "test failure"))
	require.Contains(t, get(), "test failure")
	src.Since = new(time.Now())
	src.Requested = nil
	src.Heads = []string{rev.SHA}
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{rev}, ""))
	_, err = store.Claim(ctx, e.orgID)
	require.Error(t, err)
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{rev, {Kind: "request", SHA: rev.SHA, Ref: "42"}}, ""))
	review, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, "request/42", review.Ref)
	tree["pr-only/go.mod"] = []byte("module example.org/pr")
	tree["pr-only/docs/start.md"] = []byte("# Start")
	preview, err := w.prepare(ctx, review, tree)
	require.NoError(t, err)
	require.True(t, slices.ContainsFunc(preview, func(task analyzer.Task) bool { return task.Prefix == "pr-only" && task.Profile == "go-default" }))
	require.NotContains(t, get(), "pr-only")
	require.Equal(t, expected, inventory(), "PR files stay out of the default branch catalogue")

	require.NoError(t, store.Finish(ctx, review, nil, nil, "test"))
	base, mergeBase := strings.Repeat("b", 40), strings.Repeat("c", 40)
	m := mrManifest("42")
	m.Source.InstanceKey = _checksInstance
	now := e.clock.Now()
	r := mrRecord(t, "merge_request", "9001", "", "v1", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(42), State: "open", HeadSha: rev.SHA, BaseSha: &base, MergeBaseSha: &mergeBase,
		SourceBranch: "topic", TargetBranch: "main", OpenedAt: now, UpdatedAt: &now,
	})
	e.submit(t, pack(t, m, r))
	require.NoError(t, store.Tick(ctx, e.orgID))
	require.NoError(t, store.Tick(ctx, e.orgID))
	comparison, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, "base", comparison.Reason)
	require.Equal(t, mergeBase, comparison.SHA)
	require.NoError(t, store.Finish(ctx, comparison, nil, nil, "test"))
	_, err = store.Claim(ctx, e.orgID)
	require.Error(t, err)
	next := entity.CloudRevision{SHA: strings.Repeat("d", 40), Kind: "default", Ref: "main"}
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{next}, ""))
	changed, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	_, err = w.prepare(ctx, changed, analyzer.Tree{"README.md": []byte("# Updated")})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"README.md": next.SHA}, inventory(), "a deleted file leaves the catalogue")
	require.NoError(t, store.Finish(ctx, changed, nil, nil, "test"))
	require.Contains(t, post("ci"), `"mode":"ci"`)
	require.NoError(t, store.Tick(ctx, e.orgID))
	require.Contains(t, get(), `"mode":"ci"`)
}

func TestCloudPausePreservesManualRun(t *testing.T) {
	e := newIdentityEnv(t)
	e.bindRepository(t, e.project, "44")
	ctx := t.Context()
	store := newCloudRepo(e.app)
	require.NoError(t, store.Tick(ctx, e.orgID))
	actor := entity.Subject{OrganizationID: e.orgID, UserID: e.admin.UserID}
	_, err := store.Execution(ctx, actor, e.project, "run")
	require.NoError(t, err)
	src, err := store.Due(ctx, e.orgID)
	require.NoError(t, err)
	until := time.Now().UTC().Add(time.Hour)
	pause := func(at time.Time) {
		_, err := e.owner.Exec(ctx, "UPDATE connect.connection SET paused_until=$2 WHERE id=$1", uuid.UUID(src.Connection), at)
		require.NoError(t, err)
	}
	pause(until)
	require.NoError(t, store.DeferPoll(ctx, src, time.Now()))
	// A second repository in the same project can still poll. Even if it
	// fails, the pause must retain the request without spinning on the error.
	other, err := store.Due(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, src.Project, other.Project)
	require.NotEqual(t, src.Connection, other.Connection)
	require.NoError(t, store.Schedule(ctx, other, time.Now(), nil, "access denied"))
	for {
		next, dueErr := store.Due(ctx, e.orgID)
		if errors.Is(dueErr, pgx.ErrNoRows) {
			break
		}
		require.NoError(t, dueErr)
		require.NotEqual(t, src.Project, next.Project)
	}
	state, err := store.Execution(ctx, actor, e.project, "")
	require.NoError(t, err)
	require.True(t, state.Pending)
	require.NotEmpty(t, state.Runs)
	require.Equal(t, "queued", state.Runs[0].Status)
	require.Contains(t, state.Runs[0].Detail, until.Format("15:04:05"))
	pause(time.Now().Add(-time.Minute))
	src, err = store.Due(ctx, e.orgID)
	require.NoError(t, err)
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{{Kind: "default", Ref: "main", SHA: strings.Repeat("a", 40)}}, ""))
	pause(until)
	_, err = store.Claim(ctx, e.orgID)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	pause(time.Now().Add(-time.Minute))
	job, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, "manual", job.Reason)
	require.NoError(t, store.DeferScan(ctx, job, time.Now()))
	retry, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	require.Equal(t, job.ID, retry.ID)
	require.Greater(t, retry.Attempt, job.Attempt)
	require.NoError(t, store.DeferScan(ctx, job, until)) // stale attempt
	require.NoError(t, store.DeferScan(ctx, retry, until))
	_, err = store.Claim(ctx, e.orgID)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	state, err = store.Execution(ctx, actor, e.project, "")
	require.NoError(t, err)
	require.False(t, state.Pending)
	_, err = store.Execution(ctx, actor, e.project, "run")
	require.NoError(t, err)
	var retried bool
	for range 2 {
		next, err := store.Due(ctx, e.orgID)
		require.NoError(t, err)
		retried = retried || next.Scope == other.Scope
	}
	require.True(t, retried, "a new manual request retries a previously failed poll immediately")
}

func TestCloudPrivateAdapters(t *testing.T) {
	sha := strings.Repeat("a", 40)
	archive := []byte("fixture archive")
	check := func(t *testing.T, e gitLabTestEnv) {
		e.probe(t)
		input := adaptersdk.SnapshotRequest{Repository: "7"}
		status, body := e.call(t, http.MethodPost, "repository-snapshot", input)
		require.Equal(t, 200, status, string(body))
		var reply adaptersdk.RepositorySnapshot
		require.NoError(t, json.Unmarshal(body, &reply))
		require.Contains(t, reply.Revisions, adaptersdk.RepositoryRevision{Kind: "default", Ref: "main", Sha: sha})
		input.Sha = &sha
		status, body = e.call(t, http.MethodPost, "repository-snapshot", input)
		require.Equal(t, 200, status, string(body))
		require.NoError(t, json.Unmarshal(body, &reply))
		require.NotNil(t, reply.Archive)
		require.Equal(t, archive, *reply.Archive)
		require.NotContains(t, e.logs.String(), string(archive))
	}
	t.Run("github", func(t *testing.T) {
		e, f := newGitHubFixture(t)
		f.responses["/repos/demo/project-7/branches"] = json.RawMessage(`[{"name":"main","commit":{"sha":"` + sha + `"}}]`)
		f.responses["/repos/demo/project-7/tarball/"+sha] = archive
		check(t, e)
	})
	t.Run("gitlab", func(t *testing.T) {
		fallback := &gitLabFixture{}
		e := newGitLabTestEnvWithSource(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("PRIVATE-TOKEN") != _gitLabToken {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			switch r.URL.Path {
			case "/api/v4/projects/7/repository/branches":
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`[{"name":"main","commit":{"id":"` + sha + `"}}]`))
			case "/api/v4/projects/7/repository/archive.tar.gz":
				if r.URL.Query().Get("sha") != sha {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				_, _ = w.Write(archive)
			default:
				fallback.ServeHTTP(w, r)
			}
		}))
		check(t, e)
	})
}

// An open MR may predate onboarding. Its cloud reports still belong to the
// matrix confirmed at scan time, even without a CI pipeline or upload token.
func TestCloudSummaryWithoutPipeline(t *testing.T) {
	t.Run("fresh", func(t *testing.T) { checkCloudSummary(t, false) })
	t.Run("reuse", func(t *testing.T) { checkCloudSummary(t, true) })
}

func checkCloudSummary(t *testing.T, reuse bool) {
	e := newIdentityEnv(t)
	ctx := t.Context()
	store := newCloudRepo(e.app)
	require.NoError(t, store.Tick(ctx, e.orgID))
	src, err := store.Due(ctx, e.orgID)
	require.NoError(t, err)
	head, base := strings.Repeat("a", 40), strings.Repeat("b", 40)
	m := mrManifest("42")
	m.Source.InstanceKey = _checksInstance
	page := pack(t, m, mrRecord(t, "merge_request", "9001", "", "v1", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(42), State: "open", HeadSha: head, BaseSha: &base,
		SourceBranch: "topic", TargetBranch: "main", OpenedAt: e.clock.Now(),
	}))
	first := e.submit(t, page)
	mr := mrID(t, e.normalized, "9001")
	e.clock.Advance(time.Minute)
	project := uuid.UUID(e.project)
	confirmed := e.confirm(t, project, `"0"`, uuid.New(),
		row(e.goComponent, "go", "code", "builtin", "go-default"),
		row(e.goComponent, "", "secrets", "builtin", "gitleaks-default"),
		row(e.goComponent, "", "sca", "builtin", "trivy-default"))
	require.Equal(t, http.StatusCreated, confirmed.Code, confirmed.Body.String())
	e.clock.Advance(time.Minute)
	original := head
	if reuse {
		original = strings.Repeat("c", 40)
	}
	for _, scan := range []struct{ sha, ref, rule string }{{original, "request/42", "nilerr"}, {base, "", "errcheck"}} {
		pkg := reportPackageOf(t, _checksInstance, scan.sha, reportSpec{
			name: "lint.sarif", kind: "code", format: "sarif", producer: "golangci-lint", version: "2.15.0",
			component: &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"},
			content:   sarifOf(hit{scan.rule, "services/billing/order.go", 5, ""}), exit: "findings", completeness: "complete",
			rulesHash: strings.Repeat("3", 64),
		})
		rc, err := e.uc.SubmitCloud(ctx, entity.Subject{OrganizationID: e.orgID, ProjectID: e.project, UserID: e.admin.UserID}, src.Connection, src.Scope, scan.ref, bytes.NewReader(pkg))
		require.NoError(t, err)
		require.NoError(t, e.uc.ProcessPackage(ctx, e.orgID, rc.ID))
		e.drain(t)
		if reuse && scan.sha == original {
			key := e.goComponent.String()
			require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{{Kind: "default", Ref: "main", SHA: original}}, ""))
			job, err := store.Claim(ctx, e.orgID)
			require.NoError(t, err)
			job.Scanned = map[string]string{key: "digest"}
			require.NoError(t, store.Finish(ctx, job, []string{"go-default"}, []uuid.UUID{uuid.UUID(rc.ID)}, ""))
			require.NoError(t, store.Tick(ctx, e.orgID))
			require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{{Kind: "request", Ref: "42", SHA: head}}, ""))
			review, err := store.Claim(ctx, e.orgID)
			require.NoError(t, err)
			require.Equal(t, head, review.SHA)
			changed, err := store.Reuse(ctx, review, map[string]string{key: "changed"})
			require.NoError(t, err)
			require.Empty(t, changed)
			manual := review
			manual.Reason = "manual"
			forced, err := store.Reuse(ctx, manual, job.Scanned)
			require.NoError(t, err)
			require.Empty(t, forced)
			main := review
			main.Reason, main.Ref = "default", "main"
			cached, err := store.Reuse(ctx, main, job.Scanned)
			require.NoError(t, err)
			require.Empty(t, cached, "a review report cannot establish a missing default branch baseline")
			review.Reused, err = store.Reuse(ctx, review, job.Scanned)
			require.NoError(t, err)
			require.Equal(t, job.ID.String(), review.Reused[key])
			var refreshed []entity.ID
			review.Refresh = func(_ context.Context, id entity.ID) error { refreshed = append(refreshed, id); return nil }
			require.NoError(t, store.Finish(ctx, review, nil, nil, ""))
			require.Contains(t, refreshed, mr)
			// A reuse must not extend the lifetime of the original evidence.
			_, err = e.owner.Exec(ctx, "UPDATE change.cloud_run SET finished_at=now()-interval '8 days' WHERE id=$1", uuid.UUID(job.ID))
			require.NoError(t, err)
			expired, err := store.Reuse(ctx, review, job.Scanned)
			require.NoError(t, err)
			require.Empty(t, expired)
		}
	}
	source := &summaryTestAdapter{source: entity.AreaSource{InstanceID: *first.SourceInstanceID, Kind: entity.ScopeRepository, NativeScopeID: "42", Active: true, ConnectionStatus: entity.ConnectionActive}, fetch: func(entity.FetchInput) []byte { return page }}
	deps, err := newSummaryDeps(e.app, source, e.norm, new(calc.UseCase), e.store, prometheus.NewRegistry())
	require.NoError(t, err)
	u := newSummarizer(e.app, e.norm, e.orgs, e.clock, &summaryDecisions{Decisions: e.decisions}, deps, e.catalog)
	var id int64
	require.NoError(t, e.owner.QueryRow(ctx, `SELECT id FROM river_job WHERE kind='change.summary' AND state='available' AND args->>'mr_id'=$1`, mr.String()).Scan(&id))
	require.NoError(t, u.RunSummary(ctx, entity.ChangeSummaryJob{OrganizationID: e.orgID, MRID: mr}, completeJob(id)))
	member := e.exceptionActor(t, "cloud-summary-member", []roleInput{{Role: "project_manager", ProjectID: &project}})
	summaryReadAPI(t, e, *first.SourceInstanceID, entity.ID(e.userID(t, e.orgID, "cloud-summary-member")))
	path := "/api/v1/merge-requests/" + mr.String() + "/summary?head_sha=" + head
	summary := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, member, path, "MergeRequestSummary"))
	require.Nil(t, summary.Ci)
	require.Equal(t, &base, summary.BaseSha)
	require.NotNil(t, summary.ReviewImpact)
	require.NotEmpty(t, *summary.ReviewImpact)
	impact := (*summary.ReviewImpact)[0]
	require.Equal(t, openapi.AnalysisKind("code"), impact.AnalysisKind)
	require.Equal(t, 1, impact.Introduced)
	require.Equal(t, 1, impact.Resolved)
	if reuse {
		require.Equal(t, new(1), impact.Reused)
	}
	require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(ctx, e.orgID, func(ctx context.Context) error {
		repo := changerepo.NewRepo(e.app)
		points, err := repo.TaskDebt(ctx, e.orgID, e.project, []entity.ID{mr}, 1<<60, e.clock.Now())
		require.NoError(t, err)
		require.Len(t, points, 1)
		require.Equal(t, head, points[0].HeadSHA)
		require.Equal(t, 1, points[0].Introduced)
		require.Equal(t, 1, points[0].Resolved)
		rev, err := repo.PublicationRevision(ctx, e.orgID, mr)
		require.NoError(t, err)
		require.NotEmpty(t, rev.Technical.Streams)
		return nil
	}))
}

func TestSourceRetryAt(t *testing.T) {
	until := time.Now().UTC().Add(time.Hour)
	for _, err := range []error{
		&entity.RetryLaterError{At: until, Err: entity.ErrConnectionPaused},
		&entity.AdapterError{Class: entity.CallPaused, Code: entity.SourceRateLimited, RetryAt: &until},
		&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceRateLimited, RetryAt: &until},
	} {
		got, paused := sourceRetryAt(err)
		require.True(t, paused)
		require.Equal(t, until, got)
	}
	_, paused := sourceRetryAt(&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceAuth})
	require.False(t, paused)
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceAuth}, ""), "права")
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceTimeout}, ""), "вовремя")
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Detail: "source address refused: host_not_allowed"}, ""), "адрес")
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Code: "unavailable"}, ""), "подключение")
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Detail: "source response exceeds the size limit"}, ""), "Размер")
	require.Contains(t, sourceFailure(&entity.AdapterError{Class: entity.CallSource, Detail: "empty repository archive"}, ""), "пустой архив")
	require.Equal(t, "fallback", sourceFailure(errors.New("internal details"), "fallback"))
}
