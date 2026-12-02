package app

import (
	"context"
	"encoding/json"
	"math"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	auditrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	linkrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/link"
	normrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/normalize"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/audit"
	linkuc "github.com/Avtobot22/craftPulse/backend/internal/usecase/link"
	"github.com/Avtobot22/craftPulse/backend/migrations"
)

func linkedTask(t *testing.T, e *normalizeEnv, instance, native, key string) entity.ID {
	t.Helper()
	m := importManifest("1")
	m.Source.InstanceKey = instance
	record := task(t, native, "Task "+key, "v1")
	var p map[string]any
	require.NoError(t, json.Unmarshal(record.Payload, &p))
	p["task_key"] = key
	record.Payload = mustMarshal(t, p)
	rc := e.imported(t, e.admin, pack(t, m, record))
	e.drain(t)
	area, err := e.norm.AreaOf(t.Context(), e.orgID, *rc.SourceInstanceID, entity.ObjectTrackerProject, "10000")
	require.NoError(t, err)
	return area
}

func bindLinkArea(t *testing.T, e *normalizeEnv, area entity.ID) {
	t.Helper()
	_, err := e.owner.Exec(t.Context(), `INSERT INTO org.project_area (organization_id,project_id,area_id,valid,known_seq)
 VALUES ($1,$2,$3,tstzrange($4,NULL,'[)'),1)`, uuid.UUID(e.orgID), uuid.UUID(e.project), uuid.UUID(area), e.clock.Now())
	require.NoError(t, err)
}

func candidateMR(t *testing.T, e *normalizeEnv, id, title, branch, revision string, updated time.Time) entity.Receipt {
	t.Helper()
	record := mrState(t, id, "42", title, revision, updated, nil)
	var p map[string]any
	require.NoError(t, json.Unmarshal(record.Payload, &p))
	p["source_branch"] = branch
	record.Payload = mustMarshal(t, p)
	rc := e.imported(t, e.admin, pack(t, mrManifest("42"), record))
	e.drain(t)
	return rc
}

func linkCandidateCount(t *testing.T, e *normalizeEnv, where string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT count(*) FROM link.edge WHERE organization_id=$1 AND "+where, append([]any{uuid.UUID(e.orgID)}, args...)...).Scan(&n))
	return n
}

func TestNormalizeLinks_ProjectScopeAmbiguityAndRejection(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	j1 := linkedTask(t, e, "jira-one.test", "1", "PA-7")
	j2 := linkedTask(t, e, "jira-two.test", "1", "PA-7")
	repo := e.imported(t, e.admin, pack(t, mrManifest("42"), mrRepository(t, "42", "team/repo", "r1")))
	e.drain(t)
	bindLinkArea(t, e, j1)
	bindLinkArea(t, e, mrArea(t, e, repo, "42"))
	first := candidateMR(t, e, "9001", "No task key", "feature/PA-7-cache", "v1", _t1)
	assert.Equal(t, 1, linkCandidateCount(t, e, "status='candidate' AND superseded_seq IS NULL"))
	var evidence string
	var edge, taskID uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id,from_object_id,evidence::text FROM link.edge WHERE superseded_seq IS NULL`).Scan(&edge, &taskID, &evidence))
	assert.JSONEq(t, `{"field":"source_branch","fragment":"PA-7","ambiguous":false}`, evidence)
	var taskArea uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT current_area_id FROM normalize.source_object WHERE id=$1", taskID).Scan(&taskArea))
	assert.Equal(t, uuid.UUID(j1), taskArea)
	bindLinkArea(t, e, j2)
	candidateMR(t, e, "9001", "Still no key", "feature/PA-7-cache", "v2", _t2)
	assert.Equal(t, 2, linkCandidateCount(t, e, "status='candidate' AND superseded_seq IS NULL"))
	assert.Equal(t, 2, linkCandidateCount(t, e, "status='candidate' AND superseded_seq IS NULL AND evidence->>'ambiguous'='true'"))
	assert.Zero(t, linkCandidateCount(t, e, "status='confirmed'"))
	// Reject the first task. A later basis change must preserve that decision.
	var rejected uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT id FROM link.edge WHERE from_object_id=$1 AND superseded_seq IS NULL", taskID).Scan(&rejected))
	tx := persistent.NewTransactor(e.app)
	links := linkuc.New(linkuc.Deps{Repo: linkrepo.NewRepo(e.app), Tenants: platform.NewRepo(e.app), Tx: tx, Auditor: audit.New(auditrepo.NewRepo(e.app), tx, e.clock), Clock: e.clock, NewID: newID})
	require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		_, err := links.Decide(ctx, e.orgID, e.admin.UserID, entity.ID(rejected), entity.LinkReject, entity.ID(uuid.New()))
		return err
	}))
	candidateMR(t, e, "9001", "No task key", "feature/no-key", "v3", _t2.Add(time.Hour))
	assert.Zero(t, linkCandidateCount(t, e, "status='candidate' AND superseded_seq IS NULL"))
	candidateMR(t, e, "9001", "No task key", "feature/PA-7-cache", "v4", _t2.Add(2*time.Hour))
	assert.Equal(t, 1, linkCandidateCount(t, e, "status='rejected' AND superseded_seq IS NULL"))
	assert.Equal(t, 1, linkCandidateCount(t, e, "status='candidate' AND superseded_seq IS NULL"))
	before := e.n(t, "SELECT count(*) FROM link.edge")
	e.renormalize(t, first.ID)
	e.drain(t)
	assert.Equal(t, before, e.n(t, "SELECT count(*) FROM link.edge"))
}

func TestNormalizeLinks_TitleLateTaskAndClosedBasis(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	tracker := linkedTask(t, e, "jira-one.test", "1", "PA-7")
	repo := e.imported(t, e.admin, pack(t, mrManifest("42"), mrRepository(t, "42", "team/repo", "r1")))
	e.drain(t)
	bindLinkArea(t, e, tracker)
	bindLinkArea(t, e, mrArea(t, e, repo, "42"))
	candidateMR(t, e, "9001", "Fix PA-7", "feature/plain", "v1", _t1)
	candidateMR(t, e, "9002", "Fix LATE-9", "feature/plain", "v1", _t1)
	candidateMR(t, e, "9003", "No key", "feature/plain", "v1", _t1)
	assert.Equal(t, 1, linkCandidateCount(t, e, "method='title_key' AND superseded_seq IS NULL"))
	linkedTask(t, e, "jira-one.test", "2", "LATE-9")
	assert.Equal(t, 2, linkCandidateCount(t, e, "method='title_key' AND superseded_seq IS NULL"))
	candidateMR(t, e, "9001", "No key now", "feature/plain", "v2", _t2)
	assert.Equal(t, 1, linkCandidateCount(t, e, "method='title_key' AND superseded_seq IS NULL"))
	assert.Equal(t, 1, linkCandidateCount(t, e, "method='title_key' AND superseded_seq IS NOT NULL"))
}

func TestNormalizeLinks_VerifiedPipelineOnly(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	candidateMR(t, e, "9001", "No key", "feature/plain", "v1", _t1)
	rc := e.imported(t, e.admin, pack(t, ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5002", project: "42", sha: _headB, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5003", project: "43", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"})))
	e.drain(t)
	e.renormalize(t, rc.ID)
	e.drain(t)
	assert.Equal(t, 1, linkCandidateCount(t, e, "link_type='mr_run' AND status='confirmed' AND method='source_explicit' AND superseded_seq IS NULL"))
	var native string
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT o.native_id FROM link.edge e JOIN normalize.source_object o ON o.id=e.to_object_id WHERE e.link_type='mr_run'`).Scan(&native))
	assert.Equal(t, "5001", native)
}

func TestNormalizeLinks_PipelineBeforeMergeRequest(t *testing.T) {
	t.Parallel()
	e, browser := codeEnv(t)
	rc := e.imported(t, e.admin, pack(t, ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5002", project: "42", sha: _headB, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5003", project: "43", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5004", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1})))
	e.drain(t)
	assert.Zero(t, linkCandidateCount(t, e, "link_type='mr_run'"))
	before := int64(e.n(t, "SELECT max(known_seq) FROM normalize.ci_run_version"))
	run := runID(t, e, "5001")
	path := "/api/v1/pipelines/" + run.String()
	oldPipeline := decode[openapi.Pipeline](t, codeRead(t, e.loginEnv, browser, path, "Pipeline"))
	assert.Nil(t, oldPipeline.MergeRequestId)

	candidateMR(t, e, "9002", "Shares the commit", "feature/plain", "v1", _t1)
	assert.Zero(t, linkCandidateCount(t, e, "link_type='mr_run'"))
	lateMR := candidateMR(t, e, "9001", "The source's merge request", "feature/plain", "v1", _t1)
	require.Equal(t, 1, linkCandidateCount(t, e,
		"link_type='mr_run' AND status='confirmed' AND method='source_explicit' AND superseded_seq IS NULL"))

	var pipeline, mr string
	var originalReceipt uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT run_object.native_id, mr_object.native_id, e.receipt_id
 FROM link.edge e
 JOIN normalize.source_object run_object ON run_object.organization_id=e.organization_id AND run_object.id=e.to_object_id
 JOIN normalize.source_object mr_object ON mr_object.organization_id=e.organization_id AND mr_object.id=e.from_object_id
 JOIN normalize.ci_run_version v ON v.organization_id=e.organization_id AND v.run_id=e.to_object_id
     AND v.superseded_seq IS NULL
 WHERE e.organization_id=$1 AND e.link_type='mr_run' AND e.superseded_seq IS NULL`, uuid.UUID(e.orgID)).Scan(&pipeline, &mr, &originalReceipt))
	assert.Equal(t, "5001", pipeline)
	assert.Equal(t, "9001", mr)
	assert.Equal(t, uuid.UUID(rc.ID), originalReceipt)
	assert.Equal(t, 4, e.n(t, "SELECT count(*) FROM normalize.ci_run_version"))
	area := mrArea(t, e, rc, "42")
	scope := e.areaScope(t, e.admin, area)
	request := mrID(t, e, "9001")
	newPipeline := decode[openapi.Pipeline](t, codeRead(t, e.loginEnv, browser, path, "Pipeline"))
	assert.Equal(t, new(uuid.UUID(request)), newPipeline.MergeRequestId)
	past, err := e.norm.RunAt(t.Context(), scope, e.orgID, run, before)
	require.NoError(t, err)
	assert.Nil(t, past.Run.MRID)
	current, err := e.norm.RunAt(t.Context(), scope, e.orgID, run, math.MaxInt64)
	require.NoError(t, err)
	assert.Equal(t, &request, current.Run.MRID)
	assert.Equal(t, past.Run.ID, current.Run.ID)
	assert.Equal(t, past.Run.KnownSeq, current.Run.KnownSeq)
	previousRuns, err := e.norm.MRRunsAt(t.Context(), scope, e.orgID, request, before)
	require.NoError(t, err)
	assert.Empty(t, previousRuns)
	require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		facts, err := normrepo.NewRepo(e.app).SummaryMR(ctx, e.orgID, request, false)
		if err != nil {
			return err
		}
		current, err := e.norm.SummaryPipeline(ctx, e.orgID, facts)
		if err != nil {
			return err
		}
		assert.Equal(t, run, current.Run.RunID)
		assert.Equal(t, &request, current.Run.MRID)
		facts.KnowledgeSeq = before
		older, err := e.norm.SummaryPipeline(ctx, e.orgID, facts)
		assert.True(t, older.Run.RunID.IsZero())
		return err
	}))

	e.renormalize(t, rc.ID)
	e.renormalize(t, lateMR.ID)
	e.drain(t)
	assert.Equal(t, 1, linkCandidateCount(t, e, "link_type='mr_run'"))
}

func TestNormalizeLinks_TaskDetailReadsLatePipeline(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	tracker := linkedTask(t, e, "jira-one.test", "123", "PAY-12")
	rc := e.imported(t, e.admin, pack(t, ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"})))
	e.drain(t)
	area := mrArea(t, e, rc, "42")
	bindLinkArea(t, e, tracker)
	bindLinkArea(t, e, area)

	m := e.modules(t)
	reg := prometheus.NewRegistry()
	collection, err := newSync(e.app, e.keyring, e.connect, e.uc, e.norm, e.clock, reg)
	require.NoError(t, err)
	settings, err := newProcess(e.app, m.orgs, e.norm, e.clock)
	require.NoError(t, err)
	calculator, err := newCalc(e.app, calcModules{structure: m.orgs, facts: e.norm, testCoverage: e.norm, settings: settings, collection: collection, rights: m.access}, e.clock, reg)
	require.NoError(t, err)
	views := newView(e.app, viewModules{
		tasks: taskViews(e.norm, m.orgs, settings, collection, calculator, e.uc), code: e.norm,
		instances: e.connect, rights: m.access,
	}, e.clock)
	scope := e.areaScope(t, e.admin, tracker, area)
	var task uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM normalize.source_object WHERE organization_id=$1 AND object_kind='task' AND native_id='123'`, uuid.UUID(e.orgID)).Scan(&task))
	old, err := views.GetTask(t.Context(), e.admin, scope, entity.ID(task))
	require.NoError(t, err)
	assert.Empty(t, old.Links)

	candidateMR(t, e, "9001", "Fix PAY-12", "feature/plain", "v1", _t1)
	request, run := mrID(t, e, "9001"), runID(t, e, "5001")
	tx := persistent.NewTransactor(e.app)
	links := linkuc.New(linkuc.Deps{Repo: linkrepo.NewRepo(e.app), Tenants: platform.NewRepo(e.app), Tx: tx, Clock: e.clock, NewID: newID})
	require.NoError(t, tx.InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		_, err := links.Record(ctx, e.orgID, entity.LinkProposal{Type: entity.LinkTaskMR, From: entity.ID(task), To: request, Method: entity.LinkSourceExplicit})
		return err
	}))
	current, err := views.GetTask(t.Context(), e.admin, scope, entity.ID(task))
	require.NoError(t, err)
	require.Len(t, current.Links, 2)
	assert.Equal(t, request, current.Links[0].To.ID)
	assert.Equal(t, run, current.Links[1].To.ID)
	assert.Equal(t, entity.LinkMRRun, current.Links[1].Edge.Type)
}

func TestNormalizeLinks_PipelineLinksSurviveDowngradeAndUpgrade(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	e.imported(t, e.admin, pack(t, ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"}),
		ciRun(t, runSpec{id: "5002", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9002"})))
	e.drain(t)
	candidateMR(t, e, "9001", "Available before downgrade", "feature/plain", "v1", _t1)
	var originalLink uuid.UUID
	var knownSeq int64
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id, known_seq FROM link.edge WHERE organization_id=$1 AND link_type='mr_run'`, uuid.UUID(e.orgID)).Scan(&originalLink, &knownSeq))

	db := stdlib.OpenDBFromPool(e.owner)
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, migrations.Core())
	require.NoError(t, err)
	_, err = provider.DownTo(t.Context(), 55)
	require.NoError(t, err)
	assert.Equal(t, 2, e.n(t, "SELECT count(*) FROM normalize.ci_run_version"))
	assert.Equal(t, 1, linkCandidateCount(t, e, "id=$2 AND known_seq=$3 AND superseded_seq IS NULL", originalLink, knownSeq))
	_, err = migrate(t.Context(), e.owner)
	require.NoError(t, err)
	assert.Equal(t, 1, linkCandidateCount(t, e, "id=$2 AND known_seq=$3 AND superseded_seq IS NULL", originalLink, knownSeq))
	candidateMR(t, e, "9002", "Available after upgrade", "feature/plain", "v1", _t2)
	assert.Equal(t, 2, linkCandidateCount(t, e, "link_type='mr_run' AND superseded_seq IS NULL"))
	assert.Equal(t, 2, e.n(t, "SELECT count(*) FROM normalize.ci_run_version"))
}

func TestNormalizeLinks_ReprocessExistingUnlinkedPipeline(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	rc := e.imported(t, e.admin, pack(t, ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"})))
	e.drain(t)
	_, err := e.owner.Exec(t.Context(), `UPDATE normalize.ci_run_version SET source_mr_native_id=NULL WHERE organization_id=$1`, uuid.UUID(e.orgID))
	require.NoError(t, err)
	candidateMR(t, e, "9001", "The source's merge request", "feature/plain", "v1", _t1)
	assert.Zero(t, linkCandidateCount(t, e, "link_type='mr_run'"))

	e.renormalize(t, rc.ID)
	e.drain(t)
	require.Equal(t, 1, linkCandidateCount(t, e,
		"link_type='mr_run' AND status='confirmed' AND method='source_explicit' AND superseded_seq IS NULL"))
	e.renormalize(t, rc.ID)
	e.drain(t)
	assert.Equal(t, 1, linkCandidateCount(t, e, "link_type='mr_run'"))
}

func TestNormalizeLinks_RunCorrectionClosesExplicitLink(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	candidateMR(t, e, "9001", "No key", "feature/plain", "v1", _t1)
	e.imported(t, e.admin, pack(t, ciManifest("42"), ciRun(t, runSpec{id: "5001", project: "42", sha: _headA, status: "success", revision: "r1", updated: _t1, mr: "9001"})))
	e.drain(t)
	assert.Equal(t, 1, linkCandidateCount(t, e, "link_type='mr_run' AND superseded_seq IS NULL"))
	e.imported(t, e.admin, pack(t, ciManifest("42"), ciRun(t, runSpec{id: "5001", project: "42", sha: _headB, status: "success", revision: "r2", updated: _t2, mr: "9001"})))
	e.drain(t)
	assert.Zero(t, linkCandidateCount(t, e, "link_type='mr_run' AND superseded_seq IS NULL"))
	assert.Equal(t, 1, linkCandidateCount(t, e, "link_type='mr_run' AND superseded_seq IS NOT NULL"))
}
