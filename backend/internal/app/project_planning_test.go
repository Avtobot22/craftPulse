package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestProjectPlanningDecisionPersistsAndFollowsSourceACL(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.grantManager(t)
	e.link(t, _otherSub, "demo-person-02")
	const goal, prerequisite, independent = "38401", "38402", "38403"
	task := func(native, priority string, relations ...envelope.TaskRelatedV1) *envelope.Record {
		key := "PLAN-" + native
		fields := map[string]*string{"priority.name": &priority}
		data := envelope.TaskV1{
			ProjectNativeId: "10000", TaskKey: &key, Title: &key, TypeNativeId: "10001", StatusNativeId: "3",
			CreatedAt: e.day(0), RawFields: &fields,
		}
		if len(relations) > 0 {
			data.RelatedTasks = &relations
		}
		return mrRecord(t, "task", native, "", "current", data)
	}
	e.collect(t, jiraTasks("10000"),
		task(goal, "Highest"),
		task(prerequisite, "Low", envelope.TaskRelatedV1{TaskNativeId: goal, Label: "blocks"}), task(independent, "Medium"))
	base := "/api/v1/projects/" + e.project.String() + "/planning"
	path := base + "/" + uuid.New().String()
	request := func(user *browser, method, path string, body any) *httptest.ResponseRecorder {
		t.Helper()
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		return e.send(t, user, method, path, http.Header{
			"Content-Type": {"application/json"}, "Origin": {_site},
		}, bytes.NewReader(raw))
	}
	goalID := uuid.UUID(e.objectID(t, "task", goal))
	prerequisiteID := uuid.UUID(e.objectID(t, "task", prerequisite))
	independentID := uuid.UUID(e.objectID(t, "task", independent))
	_, err := e.owner.Exec(t.Context(), "UPDATE normalize.source_object SET restricted = true WHERE id=$1", prerequisiteID)
	require.NoError(t, err)
	in := openapi.ProjectPlanInput{
		Title: "Что берём в работу?", Goal: new("Снизить время подтверждения"), Slots: 2,
		Tasks: []openapi.ProjectPlanningTaskInput{
			{TaskId: goalID, GoalAligned: true}, {TaskId: prerequisiteID}, {TaskId: independentID},
		},
	}
	rec := request(e.admin, http.MethodPost, base+"/preview", in)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	preview := decode[openapi.ProjectPlanComparison](t, rec)
	require.Len(t, preview.Dependencies, 1)
	require.Equal(t, prerequisiteID, preview.Dependencies[0].Prerequisite.Id)
	require.Equal(t, prerequisiteID, preview.Options[0].Tasks[0].Id)
	require.Equal(t, goalID, preview.Options[0].Tasks[1].Id)
	require.Equal(t, "Highest", *preview.Options[0].Tasks[1].Priority)

	rec = request(e.admin, http.MethodPut, path, in)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	saved := decode[openapi.ProjectPlanningItem](t, rec)
	require.Equal(t, "draft", string(saved.State))
	require.Equal(t, http.StatusOK, request(e.admin, http.MethodPut, path, in).Code)
	different := in
	different.Title = "Другой вопрос"
	require.Equal(t, http.StatusConflict, request(e.admin, http.MethodPut, path, different).Code)

	deadline := e.clock.Now().Add(24 * time.Hour).UTC().Truncate(time.Microsecond)
	rec = request(e.admin, http.MethodPut, path+"/decision", openapi.ProjectPlanningDecisionInput{OwnerId: &e.adminID, Deadline: &deadline})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "open", string(decode[openapi.ProjectPlanningItem](t, rec).State))
	queue := func(user *browser) openapi.ProjectPlanning {
		t.Helper()
		rec := e.do(t, user, http.MethodGet, base+"?mode=decisions", nil)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		return decode[openapi.ProjectPlanning](t, rec)
	}
	asOwner, asMember := queue(e.admin), queue(e.member)
	require.Len(t, asOwner.Items, 1)
	require.True(t, *asOwner.Items[0].CanDecide)
	require.Len(t, asMember.Items, 1)
	require.False(t, *asMember.Items[0].CanDecide)
	pick := openapi.ProjectPlanningDecisionInput{Option: new(openapi.ProjectPlanningDecisionInputOption("goal_first"))}
	require.Equal(t, http.StatusForbidden, request(e.member, http.MethodPut, path+"/decision", pick).Code)
	rec = request(e.admin, http.MethodPut, path+"/decision", pick)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "decided", string(decode[openapi.ProjectPlanningItem](t, rec).State))
	require.Equal(t, http.StatusOK, request(e.admin, http.MethodPut, path+"/decision", pick).Code)
	require.Equal(t, "goal_first", string(*queue(e.member).Items[0].ChosenOption))

	e.rights(t, testadapter.Access{Default: "denied", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: prerequisite, Decision: "denied", ReasonCode: "personal_acl"},
		{UserID: e.memberID.String(), Decision: "allowed"},
		{UserID: e.adminID.String(), Decision: "allowed"},
	}})
	e.clock.Advance(61 * time.Second)
	require.Empty(t, queue(e.member).Items)
	require.Len(t, queue(e.admin).Items, 1)
}
