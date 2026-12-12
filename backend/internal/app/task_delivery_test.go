package app

import (
	"context"
	"crypto/sha256"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	changerepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/change"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskViews_ProjectDeliveryRequiresConfirmedVisibleExactHead(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	task, mr, pipeline, oldPipeline, repo := seedTaskDelivery(t, e)
	q := url.Values{"project_id": {e.project.String()}, "delivery_paths": {"true"}, "limit": {"1"}}
	path := _tasksPath + "?" + q.Encode()
	find := func(page openapi.TaskPage) openapi.TaskDeliveryRow {
		t.Helper()
		require.NotNil(t, page.DeliveryPaths)
		i := slices.IndexFunc(page.DeliveryPaths.Rows, func(row openapi.TaskDeliveryRow) bool { return row.Task.Id == task })
		require.NotEqual(t, -1, i)
		return page.DeliveryPaths.Rows[i]
	}
	before := taskPage(t, e.loginEnv, e.admin, q)
	require.NotNil(t, before.DeliveryPaths)
	assert.Equal(t, 90*24*time.Hour, before.DeliveryPaths.AsOf.Sub(before.DeliveryPaths.From))
	assert.Equal(t, "not_confirmed", string(find(before).MrState))
	assert.Nil(t, find(before).Mr)
	assert.Nil(t, find(before).Pipeline)
	assert.Equal(t, http.StatusBadRequest, e.do(t, e.admin, http.MethodGet, _tasksPath+"?delivery_paths=true", nil).Code)

	initial := decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.admin, _tasksPath+"/"+task.String(), "TaskDetail"))
	require.Len(t, initial.Links, 1)
	e.grantManager(t)
	res := e.json(t, e.admin, http.MethodPost, "/api/v1/links/"+initial.Links[0].Id.String()+"/decisions",
		http.Header{"Idempotency-Key": {uuid.NewString()}}, map[string]string{"decision": "confirm"})
	require.Equal(t, http.StatusOK, res.Code, res.Body.String())
	page := taskPage(t, e.loginEnv, e.admin, q)
	require.Len(t, page.Data, 1)
	row := find(page)
	assert.Equal(t, page.DeliveryPaths.Rows[0], row)
	assert.Equal(t, "jira_cloud", string(row.Provider))
	assert.Equal(t, "confirmed", string(row.MrState))
	assert.Equal(t, "confirmed", string(row.CiState))
	require.NotNil(t, row.Mr)
	require.NotNil(t, row.Pipeline)
	assert.Equal(t, mr, row.Mr.Object.Id)
	assert.Equal(t, new("Private ready MR"), row.Mr.Object.Title)
	assert.Equal(t, new(_headB), row.Mr.HeadSha)
	assert.Equal(t, pipeline, row.Pipeline.Object.Id)
	assert.Equal(t, new("#5001"), row.Pipeline.Object.DisplayKey)
	assert.Equal(t, "success", string(row.Pipeline.Outcome))
	assert.NotContains(t, codeRead(t, e.loginEnv, e.admin, path, "TaskPage").Body.String(), oldPipeline.String())

	require.Nil(t, page.DeliveryPaths.DebtHistory, "an open MR has no merged debt")
	merged := e.clock.Now().Add(-time.Minute)
	e.mrImporter(t, entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)})(mrRecord(t, "merge_request", "9001", "", "delivery-merged", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(7), Title: new("Private ready MR"), State: "merged", SourceBranch: "feature/PA-39001-retry", TargetBranch: "main",
		HeadSha: _headB, OpenedAt: merged.Add(-2 * time.Hour), UpdatedAt: &merged, MergedAt: &merged,
	}))
	missing := taskPage(t, e.loginEnv, e.admin, q)
	require.Equal(t, new(1), missing.DeliveryPaths.DebtUnavailable)
	profile, component, _ := seedTaskSummaryProfile(t, e, repo)
	seq, err := e.runner.norm.ReportKnowledge(t.Context(), e.orgID, nil)
	require.NoError(t, err)
	hash := sha256.Sum256([]byte("delivery-summary"))
	revision := entity.SummaryRevision{
		MRID: entity.ID(mr), HeadSHA: _headB, BaseSHA: _headA, ProfileVersionID: profile, PipelineState: "complete", KnowledgeSeq: seq, BuiltAt: e.clock.Now(), InputHash: hash[:],
		Technical: entity.TechnicalSummary{Streams: []entity.TechnicalStream{{ExpectedReport: entity.ExpectedReport{Kind: "code", ComponentID: component}, Complete: true, Comparable: true}}},
	}
	require.NoError(t, persistent.NewTransactor(e.app).InOrgTx(t.Context(), e.orgID, func(ctx context.Context) error {
		_, err := changerepo.NewRepo(e.app).SaveSummary(ctx, e.orgID, &revision)
		return err
	}))
	history := taskPage(t, e.loginEnv, e.admin, q).DeliveryPaths.DebtHistory
	require.NotNil(t, history)
	require.Len(t, *history, 1)
	require.Equal(t, mr, (*history)[0].MergeRequestId)
	require.Equal(t, task, (*history)[0].Tasks[0].Id)
	require.Zero(t, (*history)[0].Introduced, "a clean comparable report is measured")
	e.link(t, _otherSub, "demo-person-02")
	_, err = e.owner.Exec(t.Context(), "DELETE FROM org.project_area WHERE area_id = $1", repo)
	require.NoError(t, err)
	limited := codeRead(t, e.loginEnv, e.member, path, "TaskPage")
	masked := decode[openapi.TaskPage](t, limited)
	assert.True(t, masked.DeliveryPaths.AccessLimited)
	assert.Nil(t, masked.DeliveryPaths.DebtHistory)
	assert.Equal(t, "unavailable", string(find(masked).MrState))
	assert.Nil(t, find(masked).Mr)
	assert.Nil(t, find(masked).Pipeline)
	for _, value := range []string{mr.String(), pipeline.String(), "Private ready MR", "!7", "#5001", _headB} {
		assert.NotContains(t, limited.Body.String(), value)
	}
}

func seedTaskDelivery(t *testing.T, e *reportEnv) (task, mr, run, previousRun, area uuid.UUID) {
	t.Helper()
	created, ready := e.clock.Now().AddDate(0, 0, -15), e.clock.Now().Add(-time.Hour)
	e.collect(t, jiraTasks("10000"), mrRecord(t, "task", "39001", "", "delivery-task", envelope.TaskV1{
		ProjectNativeId: "10000", TaskKey: ptr("PA-39001"), Title: ptr("Check payment retry"), TypeNativeId: "10001", StatusNativeId: "3", CreatedAt: created,
	}))
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	submit := e.mrImporter(t, admin)
	receipt := submit(mrRepository(t, "42", "team/delivery", "delivery-repo"))
	repo, err := e.runner.norm.AreaOf(t.Context(), e.orgID, *receipt.SourceInstanceID, entity.ObjectRepository, "42")
	require.NoError(t, err)
	area = uuid.UUID(repo)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.project_area (organization_id,project_id,area_id,valid,known_seq) VALUES ($1,$2,$3,tstzrange($4,NULL,'[)'),1)",
		uuid.UUID(e.orgID), e.project, area, e.clock.Now())
	require.NoError(t, err)
	submit(mrRecord(t, "merge_request", "9001", "", "delivery-mr", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: ptr(7), Title: ptr("Private ready MR"), State: "open", SourceBranch: "feature/PA-39001-retry",
		TargetBranch: "main", HeadSha: _headB, OpenedAt: ready.Add(-time.Hour), ReadyAt: &ready, UpdatedAt: &ready,
	}), mrRevision(t, "9001", "previous-head", "old-delivery", _headA))
	e.codeImporter(t, admin)(ciManifest("42"),
		ciRun(t, runSpec{id: "5001", project: "42", sha: _headB, status: "success", revision: "p1", updated: ready, mr: "9001"}),
		ciRun(t, runSpec{id: "5002", project: "42", sha: _headA, status: "failed", revision: "p1", updated: ready, mr: "9001"}))
	return uuid.UUID(e.objectID(t, "task", "39001")), uuid.UUID(e.objectID(t, "merge_request", "9001")),
		uuid.UUID(e.objectID(t, "ci_run", "5001")), uuid.UUID(e.objectID(t, "ci_run", "5002")), area
}

func TestTaskViews_ExplicitRequirementInJUnit(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	task, _, pipeline, _, area := seedTaskDelivery(t, e)
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	e.codeImporter(t, admin)(ciManifest("42"), ciAttempt(t, attemptSpec{id: "7001", run: "5001", job: "test", fingerprint: _linux, status: "success", no: 1, seconds: 10}))
	ci := gitlabCI("5001", "7001")
	spec := reportSpec{
		name: "refund.xml", kind: "junit", format: "junit_xml", producer: "pytest", version: "8",
		exit: "success", completeness: "complete", ci: ci,
		content: []byte(`<testsuite><testcase name="refund" requirement="PA-39001"/></testsuite>`),
	}
	submit := e.codePackageImporter(t, admin)
	submit(reportPackage(t, _headA, spec))
	read := func() *[]openapi.RequirementRun {
		t.Helper()
		return decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.admin, _tasksPath+"/"+task.String(), "TaskDetail")).RequirementRuns
	}
	assert.Empty(t, read(), "unrelated SHA of the same run")
	spec.name = "refund-head.xml"
	submit(reportPackage(t, _headB, spec))
	rows := read()
	require.NotNil(t, rows)
	require.Len(t, *rows, 1)
	assert.Equal(t, pipeline, (*rows)[0].Id)
	assert.Equal(t, _headB, (*rows)[0].Sha)
	initial := decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.admin, _tasksPath+"/"+task.String(), "TaskDetail"))
	require.Len(t, initial.Links, 1)
	e.grantManager(t)
	decision := e.json(t, e.admin, http.MethodPost, "/api/v1/links/"+initial.Links[0].Id.String()+"/decisions",
		http.Header{"Idempotency-Key": {uuid.NewString()}}, map[string]string{"decision": "confirm"})
	require.Equal(t, http.StatusOK, decision.Code, decision.Body.String())
	now, service := e.clock.Now(), uuid.New()
	_, err := e.owner.Exec(t.Context(), "INSERT INTO org.service (organization_id,id,name,status,created_at) VALUES ($1,$2,'Checkout','active',$3)",
		uuid.UUID(e.orgID), service, now)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.component (organization_id,id,known_seq,service_id,repository_area_id,path_prefix,status,origin,confirmed_by,confirmed_at) VALUES ($1,uuidv7(),1,$2,$3,'','confirmed','manual',$4,$5)",
		uuid.UUID(e.orgID), service, area, e.adminID, now)
	require.NoError(t, err)
	observeDemo := func(externalID, version string, when time.Time) {
		t.Helper()
		row := entity.ProductionObservation{
			ProductionReference: entity.ProductionReference{Source: "deployment-feed", ExternalID: externalID},
			Exposure:            "demo", Environment: "review", SourceURL: "https://source.example/demo/" + externalID, OccurredAt: when, ObservedAt: now,
			Deployment: &entity.ProductionDeployment{ServiceID: entity.ID(service), Status: "succeeded", SourceSHA: version, ChangesComplete: true, Changes: []entity.ProductionChange{{AreaID: entity.ID(area), SHA: _headB}}},
		}
		res := e.json(t, e.admin, http.MethodPost, "/api/v1/projects/"+e.project.String()+"/production", nil, map[string][]entity.ProductionObservation{"observations": {row}})
		require.Equal(t, http.StatusNoContent, res.Code, res.Body.String())
	}
	readReadiness := func() openapi.TaskReleaseReadiness {
		t.Helper()
		path := "/api/v1/projects/" + e.project.String() + "/tasks/" + task.String() + "/release-readiness"
		return decode[openapi.TaskReleaseReadiness](t, codeRead(t, e.loginEnv, e.admin, path, "TaskReleaseReadiness"))
	}
	observeDemo("r1", _headA, now.Add(-time.Minute))
	assert.Empty(t, readReadiness().Tests, "JUnit on the new SHA does not describe the old demo")
	observeDemo("r2", _headB, now)
	latest := readReadiness()
	require.Len(t, latest.Tests, 1)
	assert.Equal(t, pipeline, latest.Tests[0].Id)
	assert.Equal(t, _headB, latest.Tests[0].Sha)

	_, err = e.owner.Exec(t.Context(), "DELETE FROM org.project_area WHERE area_id = $1", area)
	require.NoError(t, err)
	assert.Empty(t, read(), "repository no longer belongs to this project")
}
