package app

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	auditrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	linkrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/link"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/audit"
	linkuc "github.com/Avtobot22/craftPulse/backend/internal/usecase/link"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskProduction_ExactReleaseAndRepositoryRights(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	ctx := t.Context()
	now := e.clock.Now().UTC()
	merged := e.day(3)
	sha := strings.Repeat("d", 40)
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	submit := e.codeImporter(t, admin)
	addRepository := func(native string) (area, service entity.ID) {
		t.Helper()
		rc := submit(mrManifest(native), mrRepository(t, native, "team/prod-"+native, "v1"))
		var err error
		area, err = e.runner.norm.AreaOf(ctx, e.orgID, *rc.SourceInstanceID, entity.ObjectRepository, native)
		require.NoError(t, err)
		service = entity.ID(uuid.New())
		_, err = e.owner.Exec(ctx, "INSERT INTO org.project_area (organization_id,project_id,area_id,valid,known_seq) VALUES ($1,$2,$3,tstzrange($4,NULL,'[)'),1)",
			uuid.UUID(e.orgID), e.project, uuid.UUID(area), now)
		require.NoError(t, err)
		_, err = e.owner.Exec(ctx, "INSERT INTO org.service (organization_id,id,name,status,created_at) VALUES ($1,$2,$3,'active',$4)",
			uuid.UUID(e.orgID), uuid.UUID(service), "Service "+native, now)
		require.NoError(t, err)
		_, err = e.owner.Exec(ctx, "INSERT INTO org.component (organization_id,id,known_seq,service_id,repository_area_id,path_prefix,status,origin,confirmed_by,confirmed_at) VALUES ($1,uuidv7(),1,$2,$3,'','confirmed','manual',$4,$5)",
			uuid.UUID(e.orgID), uuid.UUID(service), uuid.UUID(area), e.adminID, now)
		require.NoError(t, err)
		return area, service
	}
	area, service := addRepository("42")
	otherArea, otherService := addRepository("43")
	mergeEvent := mrRecord(t, "mr_event", "merge/9001", "9001", "v1", envelope.MrEventV2{
		MrNativeId: "9001", EventKind: envelope.MrEventV2EventKindMerged, HeadSha: &sha,
	})
	mergeEvent.RecordClass, mergeEvent.PayloadSchema, mergeEvent.EventTime = "event", "mr_event/2", &merged
	submit(mrManifest("42"), mrRecord(t, "merge_request", "9001", "", "v1", envelope.MergeRequestV1{
		ProjectNativeId: "42", Iid: new(7), State: "merged", HeadSha: _headA,
		SourceBranch: "feature/refund", TargetBranch: "main", OpenedAt: e.day(1), MergedAt: &merged, UpdatedAt: &merged,
	}), mergeEvent)
	task, mr := e.objectID(t, "task", "31001"), e.objectID(t, "merge_request", "9001")
	tx := persistent.NewTransactor(e.app)
	links := linkuc.New(linkuc.Deps{
		Repo: linkrepo.NewRepo(e.app), Tenants: platform.NewRepo(e.app), Tx: tx, Clock: e.clock, NewID: newID,
		Auditor: audit.New(auditrepo.NewRepo(e.app), tx, e.clock),
	})
	require.NoError(t, tx.InOrgTx(ctx, e.orgID, func(ctx context.Context) error {
		_, err := links.Record(ctx, e.orgID, entity.LinkProposal{Type: entity.LinkTaskMR, From: task, To: mr, Method: entity.LinkSourceExplicit})
		return err
	}))
	roles := e.do(t, e.admin, http.MethodGet, "/api/v1/users/"+e.memberID.String()+"/roles", nil)
	require.Equal(t, http.StatusOK, roles.Code)
	entitlements := e.roles(t, e.admin, e.memberID, roles.Header().Get("ETag"), []roleInput{{Role: "tech_lead", ProjectID: &e.project}, {Role: "dev_lead", TeamID: &e.team}})
	require.Equal(t, http.StatusOK, entitlements.Code, entitlements.Body.String())
	e.link(t, _otherSub, "demo-person-02")
	productionPath := "/api/v1/projects/" + e.project.String() + "/production"
	importRollout := func(external, status string, area, service entity.ID, sha string) {
		t.Helper()
		fact := entity.ProductionObservation{
			ProductionReference: entity.ProductionReference{Source: "production-feed", ExternalID: external},
			Exposure:            "production", Environment: "primary", SourceURL: "https://source.example/releases/" + external,
			OccurredAt: e.day(4), ObservedAt: now,
			Deployment: &entity.ProductionDeployment{ServiceID: service, Status: status, ChangesComplete: true, Changes: []entity.ProductionChange{{AreaID: area, SHA: sha}}},
		}
		res := e.json(t, e.member, http.MethodPost, productionPath, nil, map[string][]entity.ProductionObservation{"observations": {fact}})
		require.Equal(t, http.StatusNoContent, res.Code, res.Body.String())
	}
	read := func(b *browser) openapi.TaskDetail {
		t.Helper()
		res := e.do(t, b, http.MethodGet, _tasksPath+"/"+task.String(), nil)
		require.Equal(t, http.StatusOK, res.Code, res.Body.String())
		return decode[openapi.TaskDetail](t, res)
	}
	importRollout("wrong-sha", "succeeded", area, service, _headB)
	importRollout("wrong-repo", "succeeded", otherArea, otherService, sha)
	importRollout("failed", "failed", area, service, sha)
	without := read(e.member)
	require.NotNil(t, without.ProductionDelivery)
	assert.Equal(t, "not_observed", string(without.ProductionDelivery.State))
	assert.Nil(t, without.ProductionDelivery.Release)
	importRollout("correct", "succeeded", area, service, sha)
	for _, id := range []string{"correct", "wrong-sha", "unconfirmed"} {
		incident := &entity.ProductionIncident{Title: "Incident " + id, Signal: "incident", ServiceIDs: []entity.ID{service}}
		if id != "unconfirmed" {
			incident.KnownCause = &entity.ProductionReference{Source: "production-feed", ExternalID: id}
		}
		observation := entity.ProductionObservation{
			ProductionReference: entity.ProductionReference{Source: "incident-feed", ExternalID: id},
			Exposure:            "production", Environment: "primary", SourceURL: "https://source.example/incidents/" + id, OccurredAt: e.day(4).Add(time.Minute), ObservedAt: now, Incident: incident,
		}
		res := e.json(t, e.member, http.MethodPost, productionPath, nil, map[string][]entity.ProductionObservation{"observations": {observation}})
		require.Equal(t, http.StatusNoContent, res.Code, res.Body.String())
	}
	with := read(e.member)
	require.NotNil(t, with.ProductionDelivery)
	require.NotNil(t, with.ProductionDelivery.Release)
	require.NotNil(t, with.ProductionDelivery.Release.ConfirmedIncidents)
	incidents := *with.ProductionDelivery.Release.ConfirmedIncidents
	require.Len(t, incidents, 1)
	assert.Equal(t, "Incident correct", incidents[0].Title)
	assert.Equal(t, "confirmed", string(with.ProductionDelivery.State))
	assert.Equal(t, uuid.UUID(mr), with.ProductionDelivery.Release.MergeRequestId)
	assert.Equal(t, sha, with.ProductionDelivery.Release.Sha)
	assert.Equal(t, "https://source.example/releases/correct", with.ProductionDelivery.Release.SourceUrl)

	readinessPath := "/api/v1/projects/" + e.project.String() + "/tasks/" + task.String() + "/release-readiness"
	readReadiness := func(b *browser, query string) openapi.TaskReleaseReadiness {
		t.Helper()
		res := e.do(t, b, http.MethodGet, readinessPath+query, nil)
		require.Equal(t, http.StatusOK, res.Code, res.Body.String())
		return decode[openapi.TaskReleaseReadiness](t, res)
	}
	observeVersion := func(exposure, external, version string, when time.Time) {
		t.Helper()
		fact := entity.ProductionObservation{
			ProductionReference: entity.ProductionReference{Source: "deployment-feed", ExternalID: external},
			Exposure:            exposure, Environment: exposure + "-eu", SourceURL: "https://source.example/releases/" + external,
			OccurredAt: when, ObservedAt: now,
			Deployment: &entity.ProductionDeployment{ServiceID: service, Status: "succeeded", SourceSHA: version, ChangesComplete: true, Changes: []entity.ProductionChange{{AreaID: area, SHA: sha}}},
		}
		res := e.json(t, e.member, http.MethodPost, productionPath, nil, map[string][]entity.ProductionObservation{"observations": {fact}})
		require.Equal(t, http.StatusNoContent, res.Code, res.Body.String())
	}
	withoutDemo := readReadiness(e.member, "")
	assert.Nil(t, withoutDemo.Demo)
	require.NotNil(t, withoutDemo.Production)
	assert.False(t, withoutDemo.CanSubmitFeedback)

	observeVersion("demo", "demo-1", _headA, e.day(4))
	demo := readReadiness(e.member, "")
	require.NotNil(t, demo.Demo)
	assert.Equal(t, _headA, demo.Demo.Revision)
	assert.Equal(t, "demo-eu", demo.Demo.Environment)
	assert.Nil(t, demo.Production, "production containing the task's change does not confirm the selected demo revision")
	assert.True(t, demo.CanSubmitFeedback)
	assert.Empty(t, demo.Tests)

	input := openapi.TaskDemoFeedbackInput{ServiceId: uuid.UUID(service), Environment: "demo-eu", Revision: _headA, Body: "Проверен сценарий возврата."}
	headers := http.Header{"Idempotency-Key": {uuid.NewString()}}
	postFeedback := func(want int) *openapi.TaskDemoFeedback {
		t.Helper()
		res := e.json(t, e.member, http.MethodPost, readinessPath, headers, input)
		require.Equal(t, want, res.Code, res.Body.String())
		if want != http.StatusCreated {
			return nil
		}
		return new(decode[openapi.TaskDemoFeedback](t, res))
	}
	created := postFeedback(http.StatusCreated)
	require.NotNil(t, created)
	require.Equal(t, created, postFeedback(http.StatusCreated))
	assert.Equal(t, e.memberID, created.AuthorId)
	input.Body = "Другой текст с тем же ключом"
	postFeedback(http.StatusConflict)
	input.Body = created.Body

	observeVersion("production", "production-1", _headA, e.day(5))
	demo = readReadiness(e.admin, "")
	require.NotNil(t, demo.Production)
	assert.Equal(t, _headA, demo.Production.Revision)
	require.Len(t, demo.Feedback, 1, "another project participant sees the saved feedback")
	assert.Equal(t, created.Id, demo.Feedback[0].Id)

	observeVersion("demo", "demo-2", _headB, e.day(6))
	latest := readReadiness(e.member, "")
	require.NotNil(t, latest.Demo)
	assert.Equal(t, _headB, latest.Demo.Revision)
	require.Len(t, latest.DemoVersions, 2)
	assert.Empty(t, latest.Feedback, "feedback on the earlier SHA must stay on that version")
	assert.Nil(t, latest.Production)
	priorVersion := "?service_id=" + service.String() + "&environment=demo-eu&revision=" + _headA
	prior := readReadiness(e.member, priorVersion)
	require.Len(t, prior.Feedback, 1)
	assert.Equal(t, created.Id, prior.Feedback[0].Id)

	_, err := e.owner.Exec(ctx, `INSERT INTO connect.connection_scope
 (organization_id,connection_id,instance_id,scope_kind,native_scope_id,display_name,area_id,status,added_at)
 VALUES ($1,$2,$3,'repository','42','Restricted repository',$4,'active',$5)`, uuid.UUID(e.orgID), e.conn, e.instance, uuid.UUID(area), now)
	require.NoError(t, err)
	e.clock.Advance(61 * time.Second)
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "area", NativeID: "42", Decision: "denied"},
	}})
	hidden := read(e.member)
	assert.Nil(t, hidden.ProductionDelivery, "the hidden link cannot disclose the release or its scope")
	assert.Empty(t, hidden.Links)
	denied := readReadiness(e.member, "")
	assert.Empty(t, denied.DemoVersions)
	assert.Empty(t, denied.Feedback)
	assert.False(t, denied.CanSubmitFeedback)
	res := e.do(t, e.member, http.MethodGet, readinessPath+priorVersion, nil)
	assert.Equal(t, http.StatusNotFound, res.Code)
	postFeedback(http.StatusNotFound)
}
