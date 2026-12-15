package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	httpctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/http"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/oidc"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/calc"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/change"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/connect"
	"github.com/Avtobot22/craftPulse/backend/migrations"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

type summaryTestAdapter struct {
	source entity.AreaSource
	fetch  func(entity.FetchInput) []byte
}

func (a *summaryTestAdapter) AreaSources(context.Context, entity.ID, []entity.ID) ([]entity.AreaSource, error) {
	return []entity.AreaSource{a.source}, nil
}

func (a *summaryTestAdapter) Fetch(_ context.Context, _, _ entity.ID, in entity.FetchInput) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(a.fetch(in))), nil
}

type summaryAccessSource struct {
	*connect.UseCase
	checkedConnection entity.ID
	now               func() time.Time
}

func (s summaryAccessSource) CheckAccess(ctx context.Context, org, conn entity.ID, in entity.SourceAccessInput) (entity.SourceAccessResult, error) {
	if conn == s.checkedConnection {
		return s.UseCase.CheckAccess(ctx, org, conn, in)
	}
	now := s.now()
	return entity.SourceAccessResult{
		Mode: entity.AccessServiceAccount, CheckedAt: now,
		Decisions: []entity.SourceAccessDecision{{Decision: entity.SourceAllowed, CheckedAt: now}},
	}, nil
}

func summaryReadAPI(t *testing.T, e *identityEnv, instance entity.ID, readers ...entity.ID) {
	t.Helper()
	const nativeAccount = "summary-reader"
	var accountID entity.ID
	tx := persistent.NewTransactor(e.app)
	require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		ids, err := e.orgs.EnsureSourceAccounts(ctx, e.orgID, instance, []entity.SourceAccount{{NativeID: nativeAccount, Kind: entity.PersonHuman}})
		accountID = ids[nativeAccount]
		return err
	}))
	person := entity.ID(e.person(t, e.orgID, nativeAccount))
	assignments, err := e.orgs.AssignAccounts(t.Context(), e.admin, entity.ID(uuid.New()), []entity.AssignmentRequest{{
		SourceAccountID: accountID, ActorKind: entity.PersonHuman, PersonID: &person,
	}})
	require.NoError(t, err)
	require.Len(t, assignments, 1)
	require.Equal(t, entity.AssignmentSaved, assignments[0].Outcome)
	for _, reader := range append(readers, e.admin.UserID) {
		_, err = e.owner.Exec(t.Context(), "UPDATE org.app_user SET person_id = $1 WHERE organization_id = $2 AND id = $3",
			uuid.UUID(person), uuid.UUID(e.orgID), uuid.UUID(reader))
		require.NoError(t, err)
	}

	serveSummaryReads(t, e, summaryAccessSource{UseCase: e.connect})
}

func serveSummaryReads(t *testing.T, e *identityEnv, sources summaryAccessSource) {
	t.Helper()
	sources.now = e.clock.Now
	orgs, rights, err := newOrgAccess(e.app, e.clock, sources, nil)
	require.NoError(t, err)
	views := newView(e.app, viewModules{code: e.norm, rights: rights}, e.clock)
	reg := prometheus.NewRegistry()
	api := newAPI(e.app, e.keyring, oidc.New(e.idp.srv.Client()), e.clock, _site, reg,
		apiModules{orgs: orgs, access: rights, connections: sources.UseCase, code: views})
	e.router = httpctrl.NewRouter(zerolog.New(e.logs), reg, health.Probes{Ready: &health.Readiness{}}, api)
}

type summaryNoteAdapter struct {
	found, body string
	externalID  string
	publishErr  error
	unknown     bool
	denied      bool
	writes      int
}

func (a *summaryNoteAdapter) FindPublished(context.Context, entity.ID, entity.ID, entity.PublicationTarget) (string, error) {
	return a.found, nil
}

func (a *summaryNoteAdapter) Publish(_ context.Context, _, _ entity.ID, in entity.PublishInput) (entity.Publication, error) {
	if a.publishErr != nil {
		return entity.Publication{}, a.publishErr
	}
	a.writes++
	a.externalID = in.ExternalID
	if a.denied {
		return entity.Publication{Status: entity.PublicationFailed, ErrorCode: entity.WritePermissionMissing}, nil
	}
	if a.unknown {
		return entity.Publication{Status: entity.PublicationUnknown}, nil
	}
	a.found, a.body = "101", in.Markdown
	return entity.Publication{Status: entity.PublicationSucceeded, ExternalID: a.found}, nil
}

type summaryDecisions struct {
	change.Decisions
	active []entity.ExceptionVersion
}

func (d *summaryDecisions) ActiveAt(context.Context, entity.ID, entity.ID, int64, time.Time) ([]entity.ExceptionVersion, error) {
	return d.active, nil
}

func TestChangeSummary_ShowsExactPipelineBeforeFirstProfile(t *testing.T) {
	t.Parallel()
	e := newIdentityEnv(t)
	started := e.clock.Now().Add(-time.Minute)
	project := uuid.UUID(e.project)
	confirmed := e.confirm(t, project, `"0"`, uuid.New(),
		row(e.goComponent, "go", "code", "builtin", "go-default"),
		row(e.goComponent, "", "secrets", "builtin", "gitleaks-default"),
		row(e.goComponent, "", "sca", "builtin", "trivy-default"),
	)
	require.Equal(t, http.StatusCreated, confirmed.Code, confirmed.Body.String())
	e.clock.Advance(time.Second)
	head, base := strings.Repeat("a", 40), strings.Repeat("b", 40)
	manifest := mrManifest("42")
	manifest.Source.InstanceKey = _checksInstance
	mrPage := pack(t, manifest, mrRecord(t, "merge_request", "9001", "", "v1", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(7), State: "open", HeadSha: head, BaseSha: &base,
		SourceBranch: "feature", TargetBranch: "main", OpenedAt: started, UpdatedAt: new(e.clock.Now()),
	}))
	first := e.submit(t, mrPage)
	require.NotNil(t, first.SourceInstanceID)
	mr := mrID(t, e.normalized, "9001")
	job := entity.ChangeSummaryJob{OrganizationID: e.orgID, MRID: mr}
	source := &summaryTestAdapter{
		source: entity.AreaSource{
			InstanceID: *first.SourceInstanceID, Kind: entity.ScopeRepository, NativeScopeID: "42",
			Active: true, ConnectionStatus: entity.ConnectionActive,
		},
		fetch: func(entity.FetchInput) []byte { return mrPage },
	}
	deps, err := newSummaryDeps(e.app, source, e.norm, new(calc.UseCase), e.store, prometheus.NewRegistry())
	require.NoError(t, err)
	u := newSummarizer(e.app, e.norm, e.orgs, e.clock, &summaryDecisions{Decisions: e.decisions}, deps, e.catalog)
	run := func() {
		t.Helper()
		var id int64
		require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM river_job
			WHERE kind = 'change.summary' AND state = 'available' AND args->>'mr_id' = $1`, mr.String()).Scan(&id))
		require.NoError(t, u.RunSummary(t.Context(), job, completeJob(id)))
	}
	run()

	e.clock.Advance(time.Second)
	pipeline := ciManifest("42")
	pipeline.Source.InstanceKey = _checksInstance
	e.submit(t, pack(t, pipeline, mrRecord(t, "ci_run", "58101", "", "v1", envelope.CiRunV1{
		ProjectNativeId: "42", RefName: "feature", Sha: head, MrNativeId: new("9001"), NativeStatus: "success",
		Outcome: "success", StartedAt: &started, FinishedAt: new(started.Add(time.Second)),
	}), mrRecord(t, "ci_attempt", "70101", "", "v1", envelope.CiAttemptV1{
		RunNativeId: "58101", JobKey: "unit", JobName: "unit", ConfigFingerprint: strings.Repeat("a", 64),
		AttemptNo: 1, NativeStatus: "success", Outcome: "success",
	})))
	run()

	member := e.exceptionActor(t, "preprofile-summary-member", []roleInput{{Role: "project_manager", ProjectID: &project}})
	summaryReadAPI(t, e, *first.SourceInstanceID, entity.ID(e.userID(t, e.orgID, "preprofile-summary-member")))
	path := "/api/v1/merge-requests/" + mr.String() + "/summary"
	summary := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, member, path+"?head_sha="+head, "MergeRequestSummary"))
	assert.Equal(t, 2, summary.RevisionNo)
	assert.Equal(t, head, summary.HeadSha)
	require.NotNil(t, summary.Ci)
	assert.Equal(t, uuid.UUID(runID(t, e.normalized, "58101")), summary.Ci.PipelineId)
	assert.Equal(t, openapi.MergeRequestSummaryCiOutcomeSuccess, summary.Ci.Outcome)
	assert.Equal(t, 1, summary.Ci.Attempts)
	assert.Equal(t, openapi.MergeRequestSummaryPipelineStateComplete, summary.PipelineState)
	assert.Equal(t, entity.PublicationNotRequested, string(summary.Publication.Status))
	assert.Empty(t, summary.NotEvaluated)
	require.NotNil(t, summary.Expected)
	assert.Nil(t, summary.Expected.MissingChecks.Denominator)
	assert.Nil(t, summary.Expected.MissingReports.Denominator)
	// A terminal CI run before the first matrix has no complete report set.
	assert.Nil(t, summary.LastGood)
	require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		_, err := deps.Store.LastGoodSummary(ctx, e.orgID, mr)
		assert.ErrorIs(t, err, entity.ErrNotFound)
		return nil
	}))
	historical := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, member, path+"?revision_no=1", "MergeRequestSummary"))
	assert.Nil(t, historical.Ci)
	assert.Equal(t, openapi.MergeRequestSummaryPipelineStateRunning, historical.PipelineState)
	assert.Zero(t, e.normalized.n(t, `SELECT count(*) FROM river_job WHERE kind = 'outbound.publish'`))
	// An old job completing after a new, CI-only summary must not enqueue it.
	require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		return u.FinishPublication(ctx, e.orgID, mr, entity.ID(historical.Id), entity.Publication{}, func(context.Context) error { return nil })
	}))
	assert.Zero(t, e.normalized.n(t, `SELECT count(*) FROM river_job WHERE kind='outbound.publish'`))
}

func TestChangeSummary_ExactHeadAndReportLifecycle(t *testing.T) {
	t.Parallel()
	e := newIdentityEnv(t)
	project := uuid.UUID(e.project)
	profile := e.confirm(t, project, `"0"`, uuid.New(),
		row(e.goComponent, "go", "code", "builtin", "go-default"),
		row(e.goComponent, "go", "sast", "import", "sarif-import"),
		row(e.goComponent, "", "secrets", "builtin", "gitleaks-default"),
		row(e.goComponent, "", "sca", "builtin", "trivy-default"),
	)
	require.Equal(t, http.StatusCreated, profile.Code, profile.Body.String())
	emptySecurityReports := func(sha string) []byte {
		t.Helper()
		component := &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"}
		// Summary evidence must match the producer versions pinned in the test catalog.
		return reportPackageOf(t, _checksInstance, sha,
			reportSpec{
				name: "gitleaks.sarif", kind: "secrets", format: "sarif", producer: "gitleaks", version: "8.28.0",
				profileID: "gitleaks-default", component: component, exit: "success", completeness: "complete",
				content: []byte(`{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"gitleaks"}},"results":[]}]}`),
			},
			reportSpec{
				name: "trivy.json", kind: "sca", format: "trivy_json", formatVersion: "2", producer: "trivy", version: "0.67.2",
				profileID: "trivy-default", component: component, exit: "success", completeness: "complete",
				content: []byte(`{"SchemaVersion":2,"ArtifactName":"services/billing","ArtifactType":"filesystem","Results":[]}`),
			},
		)
	}
	base, h1, h2 := strings.Repeat("b", 40), strings.Repeat("a", 40), strings.Repeat("c", 40)
	mrPage := func(head, version string, at time.Time) []byte {
		t.Helper()
		m := mrManifest("42")
		m.Source.InstanceKey = _checksInstance
		r := mrRecord(t, "merge_request", "9001", "", version, envelope.MergeRequestV1{
			ProjectNativeId: "42", Iid: new(7), State: "open", HeadSha: head, BaseSha: &base,
			SourceBranch: "feature", TargetBranch: "main", OpenedAt: at, UpdatedAt: &at,
		})
		return pack(t, m, r)
	}
	// The CI step can finish before GitLab has collected either the MR or its pipeline.
	archive := ciPackage(t, func(files map[string][]byte) {
		for _, name := range []string{envelope.ScanManifestName, envelope.RecordsName} {
			files[name] = bytes.ReplaceAll(files[name], []byte("d2126fca9ecbc14c5b15c22bdd35268aabb5cdac"), []byte(h1))
		}
	})
	uploaded := e.uploadCI(t, e.token.Value, archive)
	require.Equal(t, http.StatusAccepted, uploaded.Code, uploaded.Body.String())
	receipt := decode[acceptedBody](t, uploaded).ReceiptID
	require.NoError(t, e.uc.ProcessPackage(t.Context(), e.orgID, entity.ID(receipt)))
	e.drain(t)
	firstReceipt := e.readCI(t, receipt, e.token.Value)
	require.Equal(t, "accepted", firstReceipt.Status)
	assert.Nil(t, firstReceipt.ResultURL)
	assert.NotNil(t, firstReceipt.RetryAfter)

	// Even a collected pipeline cannot replace an explicit MR target from the package.
	pipelineManifest := ciManifest("42")
	pipelineManifest.Source.InstanceKey = _checksInstance
	e.submit(t, pack(t, pipelineManifest, mrRecord(t, "ci_run", "5001", "", "v1", envelope.CiRunV1{
		ProjectNativeId: "42", RefName: "feature", Sha: h1, MrNativeId: new("9001"),
		NativeStatus: "running", Outcome: "running", StartedAt: new(e.clock.Now()),
	})))
	assert.Nil(t, e.readCI(t, receipt, e.token.Value).ResultURL)

	e.clock.Advance(time.Second)
	first := e.submit(t, mrPage(h1, "v1", e.clock.Now()))
	require.NotNil(t, first.SourceInstanceID)
	mr := mrID(t, e.normalized, "9001")
	pendingReceipt := e.readCI(t, receipt, e.token.Value)
	assert.Equal(t, "accepted", pendingReceipt.Status)
	assert.Nil(t, pendingReceipt.ResultURL)
	require.NotNil(t, pendingReceipt.RetryAfter)
	assert.Positive(t, *pendingReceipt.RetryAfter)
	job := entity.ChangeSummaryJob{OrganizationID: e.orgID, MRID: mr}
	source := &summaryTestAdapter{source: entity.AreaSource{
		InstanceID: *first.SourceInstanceID, Kind: entity.ScopeRepository, NativeScopeID: "42",
		Active: true, ConnectionStatus: entity.ConnectionActive,
	}}
	page := mrPage(h1, "v1", e.clock.Now())
	onFetch := func() {}
	source.fetch = func(in entity.FetchInput) []byte {
		assert.Equal(t, "merge_requests", in.SchemaID)
		assert.Equal(t, []entity.ObjectKey{{ObjectKind: "merge_request", NativeID: "9001"}}, in.ObjectKeys)
		onFetch()
		return page
	}
	deps, err := newSummaryDeps(e.app, source, e.norm, new(calc.UseCase), e.store, prometheus.NewRegistry())
	require.NoError(t, err)
	decisions := &summaryDecisions{Decisions: e.decisions}
	u := newSummarizer(e.app, e.norm, e.orgs, e.clock, decisions, deps, e.catalog)
	count := e.normalized.n
	run := func() {
		t.Helper()
		var id int64
		require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM river_job
			WHERE kind = 'change.summary' AND state = 'available'`).Scan(&id))
		require.NoError(t, u.RunSummary(t.Context(), job, completeJob(id)))
	}
	enqueue := func() {
		t.Helper()
		tx := persistent.NewTransactor(e.app)
		require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
			return deps.Queue.Enqueue(ctx, job, entity.QueueInteractive)
		}))
	}
	checkReady := func(head, state string) uuid.UUID {
		t.Helper()
		var id uuid.UUID
		var gotHead, gotState string
		require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id, head_sha, pipeline_state
			FROM change.summary_revision WHERE mr_id = $1 AND status = 'ready'`, uuid.UUID(mr)).Scan(&id, &gotHead, &gotState))
		assert.Equal(t, head, gotHead)
		assert.Equal(t, state, gotState)
		return id
	}
	assertItem := func(id uuid.UUID, kind, reason string, n int) {
		t.Helper()
		assert.Equal(t, n, count(t, `SELECT count(*) FROM change.summary_item
			WHERE summary_revision_id = $1 AND item_kind = $2 AND COALESCE(reason_code,'') = $3`, id, kind, reason))
	}

	br := e.submit(t, e.codeReport(t, base, "feature", "8101", sarifOf(
		hit{rule: "fixed", path: "src/main.go", line: 2},
		hit{rule: "accepted", path: "src/main.go", line: 3},
	)))
	finds := e.identities(t, br)
	require.Len(t, finds, 2)
	require.Equal(t, "accepted", finds[0].rule)
	decision := entity.ID(uuid.New())
	decisions.active = []entity.ExceptionVersion{{
		ID: decision, FindingKind: entity.FindingCode, Status: entity.ExceptionApproved,
		ExceptionDraft: entity.ExceptionDraft{EffectiveFrom: e.clock.Now(), ExpiresAt: e.clock.Now().Add(time.Hour), Scope: entity.ExceptionScope{
			AreaID: entity.ID(e.areas["42"]), ComponentID: entity.ID(e.goComponent), FindingID: entity.ID(finds[0].identity),
		}},
	}}
	e.submit(t, emptySecurityReports(h1))
	e.submit(t, e.codeReport(t, h1, "feature", "8102", sarifOf(), "success", "complete"))
	link := e.awaitCIResult(t, receipt, run)
	assert.Equal(t, "/merge-requests/"+mr.String()+"/summary?head_sha="+h1, link)
	ready := checkReady(h1, "running")
	assertItem(ready, "resolved", "", 1)
	assertItem(ready, "accepted", "", 1)
	assertItem(ready, "not_evaluated", "scan_missing", 1)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM change.summary_input
		WHERE summary_revision_id = $1 AND input_kind = 'decision_version' AND input_id = $2`, ready, uuid.UUID(decision)))

	sast := func(sha, name string, content []byte, ci *envelope.ScanCiCoordinates, reportTimeOffset time.Duration) []byte {
		t.Helper()
		return reportPackageOf(t, _checksInstance, sha, reportSpec{
			name: name + ".sarif", kind: "sast", format: "sarif", producer: "opengrep", version: "1.33.1",
			profileID: "sarif-import", mode: envelope.ScanToolRunModeImport, ci: ci,
			component: &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"},
			content:   content, exit: "findings", completeness: "complete", reportTimeOffset: reportTimeOffset,
		})
	}
	sastCI := func(job string, attempt int) *envelope.ScanCiCoordinates {
		ci := gitlabCI("58101", job)
		ci.RefName, ci.MrNativeId, ci.AttemptNo = "feature", new("9001"), &attempt
		return ci
	}
	e.submit(t, sast(h1, "h1", sarifOf(), nil, 0))
	e.clock.Advance(time.Second)
	fetches := 0
	page2 := mrPage(h2, "v2", e.clock.Now())
	onFetch = func() {
		fetches++
		if fetches == 2 {
			page = page2
		}
	}
	run()
	require.Equal(t, 2, fetches)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM change.summary_revision WHERE status = 'stale' AND stale_reason = 'new_head'`))
	assert.Zero(t, count(t, `SELECT count(*) FROM river_job WHERE kind = 'outbound.publish'`))
	onFetch = func() {}

	// Head A remains the target as the MR advances.
	assert.Equal(t, &link, e.readCI(t, receipt, e.token.Value).ResultURL)

	e.submit(t, page2)
	e.submit(t, emptySecurityReports(h2))
	manifest := ciManifest("42")
	manifest.Source.InstanceKey = _checksInstance
	e.submit(t, pack(t, manifest, mrRecord(t, "ci_run", "58101", "", "v1", envelope.CiRunV1{
		ProjectNativeId: "42", RefName: "feature", Sha: h2, MrNativeId: new("9001"), NativeStatus: "failed",
		Outcome: "failed", StartedAt: new(e.clock.Now()), FinishedAt: new(e.clock.Now()),
	}), mrRecord(t, "ci_attempt", "70101", "", "v1", envelope.CiAttemptV1{
		RunNativeId: "58101", JobKey: "craftpulse-go-default", JobName: "craftpulse-go-default",
		ConfigFingerprint: strings.Repeat("a", 64), AttemptNo: 1, NativeStatus: "failed", Outcome: "failed",
	})))
	source.source.CommentWriteBlocked = true
	run()
	ready = checkReady(h2, "reports_missing")
	assert.Zero(t, count(t, "SELECT count(*) FROM river_job WHERE kind='outbound.publish'"))
	assert.Equal(t, 1, count(t, "SELECT count(*) FROM change.summary_revision WHERE id=$1 AND publication_status='failed' AND publication_error_code='write_permission_missing'", ready))
	source.source.CommentWriteBlocked = false
	assert.Equal(t, &link, e.readCI(t, receipt, e.token.Value).ResultURL)
	assertItem(ready, "not_evaluated", "scan_missing", 2)
	assertItem(ready, "resolved", "", 0)

	// A completed child may have its own SHA and no MR link. Its parent still
	// points to the selected pipeline, so it updates CI metrics for the MR.
	e.submit(t, pack(t, manifest, mrRecord(t, "ci_run", "58102", "", "v1", envelope.CiRunV1{
		ProjectNativeId: "42", RefName: "feature", Sha: h1, ParentRunNativeId: new("58101"), NativeStatus: "success",
		Outcome: "success", StartedAt: new(e.clock.Now()), FinishedAt: new(e.clock.Now()),
	})))
	run()
	withChild := checkReady(h2, "reports_missing")
	assert.NotEqual(t, ready, withChild)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM change.summary_item WHERE summary_revision_id = $1
		AND item_kind = 'ci_attempts' AND jsonb_array_length(value->'run_versions') = 2`, withChild))

	e.submit(t, e.codeReport(t, h2, "feature", "8104", sarifOf(), "failed", "partial"))
	e.submit(t, sast(h2, "rejected", []byte(`{"version":"2.0.0","runs":[]}`), nil, 0))
	run()
	ready = checkReady(h2, "reports_missing")
	assertItem(ready, "not_evaluated", "scan_failed", 1)
	assertItem(ready, "not_evaluated", "import_failed", 1)

	hits := make([]hit, 0, 6)
	for i := range 6 {
		hits = append(hits, hit{rule: fmt.Sprintf("new-%d", i), path: "src/main.go", line: i + 10})
	}
	// A comparable SAST base makes the six findings new. The head report lands while the job is active.
	e.submit(t, sast(base, "base", sarifOf(), nil, 0))
	e.submit(t, e.codeReport(t, h2, "feature", "8105", sarifOf(), "success", "complete"))
	fetches = 0
	onFetch = func() {
		fetches++
		if fetches == 2 {
			e.submit(t, sast(h2, "h2", sarifOf(hits...), sastCI("70101", 1), 0))
		}
	}
	run()
	assert.Equal(t, ready, checkReady(h2, "reports_missing"))
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM river_job WHERE kind = 'change.summary' AND state = 'available'`))
	onFetch = func() {}
	previous, err := u.PublicationSummary(t.Context(), e.orgID, mr)
	require.NoError(t, err)
	require.Equal(t, "pending", previous.Revision.Publication.Status)
	run()
	ready = checkReady(h2, "complete")
	historical, err := u.ReadSummary(t.Context(), e.orgID, mr, &previous.Revision.No)
	require.NoError(t, err)
	assert.Equal(t, "superseded", historical.Status)
	assert.Equal(t, entity.PublicationStale, historical.Publication.Status)
	assert.Equal(t, 6, count(t, `SELECT count(*) FROM change.summary_item WHERE summary_revision_id = $1
		AND item_kind = 'new' AND required_right = 'security'`, ready))
	assert.Equal(t, 5, count(t, `SELECT count(*) FROM change.summary_item WHERE summary_revision_id = $1 AND rank BETWEEN 1 AND 5`, ready))
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM river_job WHERE kind = 'outbound.publish'
		AND state = 'available'`))

	// Reproduce an upgrade from jobs with no uniqueness key and revisions with no saved intent.
	db := stdlib.OpenDBFromPool(e.owner)
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Core())
	require.NoError(t, err)
	_, err = provider.DownTo(t.Context(), 55)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `UPDATE change.summary_revision SET publication_status = 'pending' WHERE id = $1`,
		uuid.UUID(previous.Revision.ID))
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `UPDATE change.summary_revision SET publication_status = 'not_requested' WHERE id = $1`, ready)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `UPDATE river_job SET unique_key = NULL WHERE kind = 'outbound.publish'`)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `INSERT INTO river_job (kind, args, queue, max_attempts)
		SELECT kind, args || jsonb_build_object('summary_revision_id', $1::text), queue, max_attempts
		FROM river_job WHERE kind = 'outbound.publish' AND state = 'available'`, uuid.NewString())
	require.NoError(t, err)
	_, err = migrate(t.Context(), e.owner)
	require.NoError(t, err)
	historical, err = u.ReadSummary(t.Context(), e.orgID, mr, &previous.Revision.No)
	require.NoError(t, err)
	assert.Equal(t, entity.PublicationStale, historical.Publication.Status)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM river_job WHERE kind = 'outbound.publish' AND state = 'cancelled'`))
	// Legacy jobs still occupy the slot while active, even for simultaneous producers.
	var enqueueWG sync.WaitGroup
	for range 2 {
		enqueueWG.Go(func() {
			assert.NoError(t, persistent.NewTransactor(e.app).InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
				if _, err := deps.Facts.SummaryMR(ctx, e.orgID, mr, true); err != nil {
					return err
				}
				return deps.Queue.Enqueue(ctx, entity.OutboundPublishJob{
					OrganizationID: e.orgID, MRID: mr, SummaryRevisionID: entity.ID(ready),
				}, entity.QueueInteractive)
			}))
		})
	}
	enqueueWG.Wait()

	// Use the HTTP entry point and the same revisions built from imported facts.
	security := e.exceptionActor(t, "summary-security", []roleInput{
		{Role: "tech_lead", ProjectID: &project}, {Role: "security_access", ProjectID: &project},
	})
	outside := e.exceptionActor(t, "summary-outside", []roleInput{{Role: "tech_lead", ProjectID: &e.other}})
	summaryReadAPI(t, e, *first.SourceInstanceID,
		entity.ID(e.userID(t, e.orgID, "summary-security")), entity.ID(e.userID(t, e.orgID, _otherSub)))
	summaryPath := "/api/v1/merge-requests/" + mr.String() + "/summary"
	read := func(b *browser, suffix string) openapi.MergeRequestSummary {
		t.Helper()
		return decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, b, summaryPath+suffix, "MergeRequestSummary"))
	}
	full := read(security, "")
	plain := read(e.lead, "")
	assert.Equal(t, ready, full.Id)
	assert.Equal(t, h2, plain.HeadSha)
	require.NotNil(t, full.Expected)
	assert.Equal(t, openapi.DataState("ASSESSED"), full.Expected.MissingChecks.State)
	assert.Equal(t, new(float64(3)), full.Expected.MissingChecks.Numerator)
	assert.Equal(t, new(float64(4)), full.Expected.MissingChecks.Denominator)
	assert.Equal(t, new(float64(0.75)), full.Expected.MissingChecks.Value)
	require.NotNil(t, plain.Expected)
	assert.Equal(t, openapi.DataState("ASSESSED"), plain.Expected.MissingChecks.State)
	assert.Equal(t, new(float64(0)), plain.Expected.MissingChecks.Numerator)
	assert.Equal(t, new(float64(1)), plain.Expected.MissingChecks.Denominator)
	assert.Equal(t, new(float64(0)), plain.Expected.MissingChecks.Value)
	receiptPath := "/api/v1" + link
	fromReceipt := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, security, receiptPath, "MergeRequestSummary"))
	assert.Equal(t, h1, fromReceipt.HeadSha)
	assert.Equal(t, "stale", string(fromReceipt.Status))
	assert.Equal(t, http.StatusNotFound, e.do(t, security, http.MethodGet,
		fmt.Sprintf("%s&revision_no=%d", receiptPath, full.RevisionNo), nil).Code)
	assert.Equal(t, http.StatusNotFound, e.do(t, outside, http.MethodGet, receiptPath, nil).Code)
	assert.Equal(t, http.StatusNotFound, e.do(t, security, http.MethodGet, summaryPath+"?head_sha="+strings.Repeat("0", 40), nil).Code)
	assert.Empty(t, full.Redactions)
	require.NotNil(t, full.ReviewImpact)
	require.Len(t, *full.ReviewImpact, 4)
	require.NotNil(t, plain.ReviewImpact)
	require.Len(t, *plain.ReviewImpact, 1)
	assert.Equal(t, openapi.AnalysisKind("code"), (*plain.ReviewImpact)[0].AnalysisKind)
	assert.Equal(t, []string{"items"}, plain.Redactions)
	assert.True(t, plain.AccessLimited)
	assert.Len(t, full.Items, len(plain.Items)+6)
	require.NotNil(t, full.Ci)
	assert.Equal(t, uuid.UUID(runID(t, e.normalized, "58101")), full.Ci.PipelineId)
	for i, item := range plain.Items {
		assert.Equal(t, i+1, item.ItemNo)
		assert.Nil(t, item.Rank)
		assert.NotEqual(t, new(openapi.AnalysisKind("sast")), item.AnalysisKind)
	}
	assert.Equal(t, "pending", string(full.Publication.Status))
	old := read(security, "?revision_no=1")
	assert.Equal(t, &base, old.BaseSha)
	assert.Equal(t, h1, old.HeadSha)
	assert.Equal(t, "stale", string(old.Status))
	assert.Equal(t, "not_requested", string(old.Publication.Status))
	assert.Equal(t, http.StatusNotFound, e.do(t, outside, http.MethodGet, summaryPath, nil).Code)

	enqueue()
	run()
	assert.Equal(t, ready, checkReady(h2, "complete"))
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM river_job WHERE kind = 'outbound.publish'
		AND state = 'available'`))

	// River still holds the older payload. Delivery must read the revision that is ready now.
	var connectionID uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT connection_id FROM connect.connection_scope
		WHERE organization_id = $1 AND area_id = $2`, uuid.UUID(e.orgID), e.areas["42"]).Scan(&connectionID))
	source.source.ConnectionID = entity.ID(connectionID)
	require.Equal(t, h2, previous.Revision.HeadSHA)
	previous.ConnectionID = source.source.ConnectionID
	canPublish, err := u.CheckPublicationHead(t.Context(), e.orgID, &previous)
	require.NoError(t, err)
	assert.False(t, canPublish, "a superseded revision cannot publish even when the head is unchanged")
	adapter := &summaryNoteAdapter{unknown: true}
	publisher, err := newPublisher(e.app, u, adapter, _site, prometheus.NewRegistry())
	require.NoError(t, err)
	var publishJobID int64
	var args []byte
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id, args FROM river_job
		WHERE kind = 'outbound.publish' AND state = 'available'`).Scan(&publishJobID, &args))
	var publishJob entity.OutboundPublishJob
	require.NoError(t, json.Unmarshal(args, &publishJob))
	require.NotEqual(t, entity.ID(ready), publishJob.SummaryRevisionID)
	adapter.publishErr = &entity.AdapterError{Class: entity.CallContractUnsupported}
	require.ErrorIs(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false), entity.ErrContractUnsupported)
	assert.Zero(t, count(t, `SELECT count(*) FROM outbound.target WHERE pending_create_action_id IS NOT NULL`))
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM outbound.action WHERE status = 'failed'`))
	adapter.publishErr = nil
	for range 2 {
		require.Error(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false))
		require.Equal(t, 1, adapter.writes)
		assert.Equal(t, 1, count(t, `SELECT count(*) FROM outbound.target WHERE pending_create_action_id IS NOT NULL`))
	}
	adapter.unknown, adapter.found = false, "101"
	require.NoError(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false))
	var no int
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT revision_no FROM change.summary_revision WHERE id = $1`, ready).Scan(&no))
	publishedRevision, err := u.ReadSummary(t.Context(), e.orgID, mr, &no)
	published := publishedRevision.Publication
	require.NoError(t, err)
	assert.Equal(t, entity.PublicationSucceeded, published.Status)
	assert.Equal(t, "101", published.ExternalID)
	assert.NotNil(t, published.PublishedAt)
	apiPublished := read(security, fmt.Sprintf("?revision_no=%d", no)).Publication
	assert.Equal(t, openapi.MergeRequestSummaryPublicationStatus(entity.PublicationSucceeded), apiPublished.Status)
	assert.Equal(t, new("101"), apiPublished.ExternalId)
	assert.NotNil(t, apiPublished.PublishedAt)
	assert.Nil(t, apiPublished.ErrorCode)
	assert.Contains(t, adapter.body, h2)
	assert.Contains(t, adapter.body, fmt.Sprintf("%s/merge-requests/%s/summary?revision_no=%d&org_slug=demo", _site, mr, no))
	assert.Contains(t, adapter.body, "Есть закрытые результаты")
	assert.NotContains(t, adapter.body, "new-0")
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM outbound.target WHERE external_id = '101' AND pending_create_action_id IS NULL`))
	assert.Equal(t, 2, adapter.writes)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM outbound.action WHERE status = 'succeeded'`))
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM audit.event WHERE operation = 'outbound.publish' AND outcome = 'succeeded'`))

	// Recount can run while a summary already occupies the unique job slot.
	// Simulate an exception expiring during the second live head read.
	recount := func() {
		t.Helper()
		require.NoError(t, u.RunExceptionRecount(t.Context(), entity.ChangeRecountJob{
			OrganizationID: e.orgID, AreaID: entity.ID(e.areas["42"]),
		}, func(context.Context) error { return nil }))
	}
	recount()
	fetches = 0
	onFetch = func() {
		fetches++
		if fetches == 2 {
			e.clock.Advance(time.Second)
			decisions.active = nil
			recount()
		}
	}
	run()
	require.Equal(t, ready, checkReady(h2, "complete"))
	onFetch = func() {}
	run()
	afterDecision := checkReady(h2, "complete")
	require.NotEqual(t, ready, afterDecision)
	assert.Zero(t, count(t, `SELECT count(*) FROM change.summary_input
		WHERE summary_revision_id = $1 AND input_kind = 'decision_version'`, afterDecision))
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM river_job
		WHERE kind = 'outbound.publish' AND state = 'available'`).Scan(&publishJobID))
	require.NoError(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false))
	refreshed, err := u.ReadSummary(t.Context(), e.orgID, mr, nil)
	require.NoError(t, err)
	assert.Equal(t, afterDecision, uuid.UUID(refreshed.ID))
	assert.Equal(t, "101", refreshed.Publication.ExternalID)
	assert.Equal(t, "101", adapter.externalID)
	assert.Contains(t, adapter.body, h2)
	assert.Contains(t, adapter.body, fmt.Sprintf("revision_no=%d", refreshed.No))

	// A CI job retry keeps the MR, head and pipeline, but publishes a new report in the next revision.
	e.clock.Advance(time.Second)
	e.submit(t, pack(t, manifest, mrRecord(t, "ci_run", "58101", "", "v2", envelope.CiRunV1{
		ProjectNativeId: "42", RefName: "feature", Sha: h2, MrNativeId: new("9001"), NativeStatus: "success",
		Outcome: "success", FinishedAt: new(e.clock.Now()),
	}), mrRecord(t, "ci_attempt", "70102", "", "v1", envelope.CiAttemptV1{
		RunNativeId: "58101", JobKey: "craftpulse-go-default", JobName: "craftpulse-go-default",
		ConfigFingerprint: strings.Repeat("a", 64), AttemptNo: 2, NativeStatus: "success", Outcome: "success",
	})))
	// Imported SARIF retains the artifact mtime, which can predate the previous job's report.
	retryReport := e.submit(t, sast(h2, "h2-retry", sarifOf(hits[:5]...), sastCI("70102", 2), -time.Minute))
	run()
	afterRetry := checkReady(h2, "complete")
	require.NotEqual(t, afterDecision, afterRetry)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM change.summary_input i
		JOIN normalize.report r ON (r.organization_id, r.id) = (i.organization_id, i.input_id)
		JOIN normalize.ci_attempt_version a ON (a.organization_id, a.attempt_id) = (r.organization_id, r.attempt_id)
		WHERE i.summary_revision_id = $1 AND i.input_kind = 'report' AND r.receipt_id = $2
			AND a.attempt_no = 2 AND a.superseded_seq IS NULL`, afterRetry, uuid.UUID(retryReport.ID)))
	assert.Equal(t, 5, count(t, `SELECT count(*) FROM change.summary_item
		WHERE summary_revision_id = $1 AND item_kind = 'new' AND required_right = 'security'`, afterRetry))
	retrySummary := read(security, "?head_sha="+h2)
	require.NotNil(t, retrySummary.Ci)
	assert.Equal(t, afterRetry, retrySummary.Id)
	assert.Equal(t, full.Ci.PipelineId, retrySummary.Ci.PipelineId)
	assert.Equal(t, 2, retrySummary.Ci.Attempts)
	assert.Equal(t, 1, retrySummary.Ci.RetriedJobs)
	prior := read(security, fmt.Sprintf("?revision_no=%d", refreshed.No))
	require.NotNil(t, prior.Ci)
	assert.Equal(t, 1, prior.Ci.Attempts)
	assert.Len(t, prior.Items, len(read(e.lead, fmt.Sprintf("?revision_no=%d", refreshed.No)).Items)+6)
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM river_job
		WHERE kind = 'outbound.publish' AND state = 'available'`).Scan(&publishJobID))
	require.NoError(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false))
	assert.Equal(t, "101", adapter.externalID)
	assert.Contains(t, adapter.body, h2)
	retrySelector := fmt.Sprintf("?revision_no=%d", retrySummary.RevisionNo)
	assert.Contains(t, adapter.body, fmt.Sprintf("%s/merge-requests/%s/summary%s&org_slug=demo", _site, mr, retrySelector))
	linked := read(security, retrySelector)
	assert.Equal(t, retrySummary.Id, linked.Id)
	assert.Equal(t, h2, linked.HeadSha)
	assert.Len(t, linked.Items, len(read(e.lead, retrySelector).Items)+5)
	assert.Equal(t, new("101"), linked.Publication.ExternalId)
	assert.Equal(t, openapi.MergeRequestSummaryPublicationStatus(entity.PublicationSucceeded), linked.Publication.Status)
	assert.Contains(t, adapter.body, "CI, смена fail → pass:")
	assert.Contains(t, adapter.body, "1 из 1 проверок")
	assert.NotContains(t, adapter.body, "new-0")

	e.clock.Advance(time.Second)
	e.submit(t, sast(h2, "h2-denied", sarifOf(hits[:4]...), nil, 0))
	run()
	latestReady := checkReady(h2, "complete")
	require.NotEqual(t, afterRetry, latestReady)
	assert.Equal(t, 4, count(t, `SELECT count(*) FROM change.summary_item
		WHERE summary_revision_id = $1 AND item_kind = 'new' AND required_right = 'security'`, latestReady))
	adapter.found, adapter.denied = "", true
	require.NoError(t, publisher.RunPublish(t.Context(), publishJob, nil, false))
	assert.Equal(t, "101", adapter.externalID)
	failed, err := u.ReadSummary(t.Context(), e.orgID, mr, nil)
	require.NoError(t, err)
	assert.Equal(t, entity.PublicationFailed, failed.Publication.Status)
	assert.Equal(t, entity.WritePermissionMissing, failed.Publication.ErrorCode)
	assert.Equal(t, 1, count(t, `SELECT count(*) FROM outbound.target WHERE external_id = '101' AND pending_create_action_id IS NULL`))
	base = strings.Repeat("e", 40)
	h3 := strings.Repeat("d", 40)
	e.clock.Advance(time.Second)
	page = mrPage(h3, "v3", e.clock.Now())
	// The publication rechecks the source before the new head is normalized.
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM river_job
		WHERE kind = 'outbound.publish' AND state = 'available'`).Scan(&publishJobID))
	publishedBody := adapter.body
	require.NoError(t, publisher.RunPublish(t.Context(), publishJob, completeJob(publishJobID), false))
	stale := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, e.adminBrowser, summaryPath, "MergeRequestSummary"))
	assert.Equal(t, latestReady, stale.Id)
	assert.Equal(t, h2, stale.HeadSha)
	assert.Equal(t, openapi.MergeRequestSummaryStatus("stale"), stale.Status)
	assert.Equal(t, new("new_head"), stale.StaleReason)
	assert.Equal(t, openapi.MergeRequestSummaryPublicationStatus(entity.PublicationStale), stale.Publication.Status)
	assert.Equal(t, publishedBody, adapter.body)
	assert.Equal(t, 5, adapter.writes)

	// An unrelated base SHA leaves complete head findings newly observed and keeps the last good revision.
	e.submit(t, page)
	require.Zero(t, count(t, "SELECT count(*) FROM change.summary_revision WHERE mr_id = $1 AND status = 'ready'", uuid.UUID(mr)))
	selectors := []string{"", "?head_sha=" + h2, fmt.Sprintf("?revision_no=%d", stale.RevisionNo)}
	for _, actor := range []*browser{security, e.lead} {
		for _, selector := range selectors {
			prior := read(actor, selector)
			assert.Equal(t, latestReady, prior.Id)
			assert.Equal(t, h2, prior.HeadSha)
			assert.Equal(t, "stale", string(prior.Status))
			assert.Equal(t, new("new_head"), prior.StaleReason)
		}
	}
	require.Zero(t, count(t, "SELECT count(*) FROM change.summary_revision WHERE mr_id = $1 AND status = 'ready'", uuid.UUID(mr)))
	e.submit(t, e.codeReport(t, h3, "feature", "8106", sarifOf(hit{rule: "observed", path: "src/main.go", line: 3})))
	run()
	assertItem(checkReady(h3, "running"), "newly_observed", "", 1)
	current := read(security, "")
	assert.Nil(t, current.BaseSha)
	// A pre-upgrade revision stored the source base SHA even without comparison evidence.
	_, err = provider.DownTo(t.Context(), 61)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `UPDATE change.summary_revision SET base_sha = $1, status = 'superseded'
		WHERE organization_id = $2 AND id = $3`, base, uuid.UUID(e.orgID), current.Id)
	require.NoError(t, err)
	_, err = provider.Up(t.Context())
	require.NoError(t, err)
	assert.Equal(t, old.BaseSha, read(security, "?revision_no=1").BaseSha)
	legacy := read(security, fmt.Sprintf("?revision_no=%d", current.RevisionNo))
	assert.Equal(t, current.Id, legacy.Id)
	assert.Equal(t, "superseded", string(legacy.Status))
	assert.Nil(t, legacy.BaseSha)
	require.NotNil(t, current.LastGood)
	assert.Equal(t, h2, current.LastGood.HeadSha)
	tx := persistent.NewTransactor(e.app)
	require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		last, err := deps.Store.LastGoodSummary(ctx, e.orgID, mr)
		require.NoError(t, err)
		assert.Equal(t, latestReady, uuid.UUID(last.ID))
		assert.Equal(t, h2, last.HeadSHA)
		assert.Equal(t, "stale", last.Status)
		assert.False(t, last.BuiltAt.IsZero())
		return nil
	}))
	// Another MR in the same visible repository has facts but has not been summarized.
	manifestMR := mrManifest("42")
	manifestMR.Source.InstanceKey = _checksInstance
	e.submit(t, pack(t, manifestMR, mrRecord(t, "merge_request", "9002", "", "v1", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(8), State: "open", HeadSha: h3,
		SourceBranch: "other", TargetBranch: "main", OpenedAt: e.clock.Now(),
	})))
	noRevision := "/api/v1/merge-requests/" + mrID(t, e.normalized, "9002").String() + "/summary"
	assert.Equal(t, http.StatusNotFound, e.do(t, e.lead, http.MethodGet, noRevision, nil).Code)

	// A deep link reads the specified historical revision and its own saved denial.
	require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		return deps.Publication.SavePublication(ctx, e.orgID, previous.Revision.ID, entity.Publication{
			Status: entity.PublicationFailed, ErrorCode: entity.WritePermissionMissing,
		})
	}))
	denied := decode[openapi.MergeRequestSummary](t, codeRead(t, e.loginEnv, e.adminBrowser,
		fmt.Sprintf("%s?revision_no=%d", summaryPath, previous.Revision.No), "MergeRequestSummary"))
	assert.Equal(t, uuid.UUID(previous.Revision.ID), denied.Id)
	assert.Equal(t, h2, denied.HeadSha)
	assert.Equal(t, openapi.MergeRequestSummaryPublicationStatus(entity.PublicationFailed), denied.Publication.Status)
	require.NotNil(t, denied.Publication.ErrorCode)
	assert.Equal(t, entity.WritePermissionMissing, *denied.Publication.ErrorCode)
	assert.Nil(t, denied.Publication.ExternalId)
	assert.Nil(t, denied.Publication.PublishedAt)
	assert.Equal(t, http.StatusBadRequest, e.do(t, e.adminBrowser, http.MethodGet, summaryPath+"?revision_no=0", nil).Code)
	assert.Equal(t, http.StatusNotFound, e.do(t, e.adminBrowser, http.MethodGet, summaryPath+"?revision_no=2147483647", nil).Code)
}
