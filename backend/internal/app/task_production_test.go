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
	with := read(e.member)
	require.NotNil(t, with.ProductionDelivery)
	require.NotNil(t, with.ProductionDelivery.Release)
	assert.Equal(t, "confirmed", string(with.ProductionDelivery.State))
	assert.Equal(t, uuid.UUID(mr), with.ProductionDelivery.Release.MergeRequestId)
	assert.Equal(t, sha, with.ProductionDelivery.Release.Sha)
	assert.Equal(t, "https://source.example/releases/correct", with.ProductionDelivery.Release.SourceUrl)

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
}
