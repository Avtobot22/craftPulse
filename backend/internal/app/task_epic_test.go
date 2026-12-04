package app

import (
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskEpicCurrentCompositionSourceACLAndObservedHistory(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, false)
	e.link(t, _otherSub, "demo-person-02")
	const epic, empty, current, child, denied, deniedChild, former, outside = "37201", "37202", "37203", "37204", "37205", "37206", "37207", "37208"
	makeTask := func(native, issueType, parent string) *envelope.Record {
		key, title, created, updated := "PA-"+native, "QA task "+native, e.day(0), e.day(4)
		payload := envelope.TaskV1{
			ProjectNativeId: "10000", TaskKey: &key, Title: &title, TypeNativeId: issueType,
			StatusNativeId: "3", CreatedAt: created, UpdatedAt: &updated,
		}
		if parent != "" {
			payload.ParentNativeId = &parent
		}
		return mrRecord(t, "task", native, "", "current", payload)
	}
	e.collect(t, jiraTasks("10000"),
		mrRecord(t, "task_type", "10099", "", "epic-type", envelope.TaskTypeV1{Name: "Эпик"}),
		mrRecord(t, "task_status", "3", "", "active", envelope.TaskStatusV1{Name: "В работе", Category: "indeterminate"}),
		makeTask(epic, "10099", ""), makeTask(empty, "10099", ""), makeTask(current, "10001", epic), makeTask(child, "10002", current),
		makeTask(denied, "10001", epic), makeTask(deniedChild, "10002", denied), makeTask(former, "10001", outside), makeTask(outside, "10001", ""))
	event := func(native, key, field string, day int, before, after *string) *envelope.Record {
		rec := mrRecord(t, "task_event", key, native, key, envelope.TaskEventV1{
			TaskNativeId: native, EventKind: envelope.TaskEventV1EventKindFieldChange, FieldNativeId: &field, BeforeValue: before, AfterValue: after,
		})
		rec.EventTime = new(e.day(day))
		rec.RecordClass = envelope.RecordRecordClassEvent
		return rec
	}
	e.collect(t, manifestOf(envelope.ManifestSchemaIdTaskEvents, envelope.SourceProviderJiraCloud, _jiraInstance, "10000"),
		event(current, "a-01", "IssueParentAssociation", 1, nil, new(epic)),
		event(denied, "a-02", "parent", 2, nil, new(epic)),
		event(former, "a-03", "parent", 2, nil, new(epic)),
		event(former, "a-04", "parent", 3, new(epic), new(outside)))
	ids := map[string]uuid.UUID{}
	for _, native := range []string{epic, empty, current, child, denied, deniedChild, former, outside} {
		var id uuid.UUID
		require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM normalize.source_object
 WHERE organization_id = $1 AND instance_id = $2 AND object_kind = 'task' AND native_id = $3`, uuid.UUID(e.orgID), e.instance, native).Scan(&id))
		ids[native] = id
	}
	path := func(native string) string { return _tasksPath + "/" + ids[native].String() }
	read := func(native string) openapi.TaskDetail {
		t.Helper()
		return decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.member, path(native), "TaskDetail"))
	}
	visible := read(epic).Epic
	require.NotNil(t, visible)
	assert.Equal(t, "epic", string(visible.Kind))
	assert.False(t, visible.AccessLimited)
	require.Len(t, visible.Members, 4)
	member := visible.Members[2]
	assert.Equal(t, ids[child], member.Task.Id)
	assert.Equal(t, "subtask", string(member.Relation))
	assert.Equal(t, new(ids[current]), member.ParentTaskId)
	assert.Equal(t, "В работе", member.Status.Name)
	require.NotNil(t, member.Task.SourceUrl)
	assert.Contains(t, *member.Task.SourceUrl, "/browse/PA-"+child)
	assert.NotContains(t, slicesCollectEpicIDs(visible.Members), ids[former])
	require.NotNil(t, visible.Flow)
	assert.Len(t, visible.Flow.Periods, 13)
	assert.Greater(t, len(visible.Flow.Weeks), 48)
	var flowEvents []openapi.TaskEpicFlowEvent
	for i := range visible.Flow.Periods {
		flowEvents = append(flowEvents, visible.Flow.Periods[i].Events...)
	}
	assert.True(t, slices.ContainsFunc(flowEvents, func(event openapi.TaskEpicFlowEvent) bool {
		return event.Task.Id == ids[former] && string(event.Kind) == "removed" && event.EventId != nil
	}))
	assert.True(t, slices.ContainsFunc(flowEvents, func(event openapi.TaskEpicFlowEvent) bool {
		return event.Task.Id == ids[current] && string(event.Kind) == "added" && event.EventId != nil
	}))
	// An ordinary parent is a decomposition, and an explicitly typed empty epic still has a payload.
	assert.Equal(t, "decomposition", string(read(current).Epic.Kind))
	assert.Nil(t, read(child).Epic)
	emptyEpic := read(empty).Epic
	require.NotNil(t, emptyEpic)
	assert.Empty(t, emptyEpic.Members)
	assert.Equal(t, "epic", string(emptyEpic.Kind))

	e.rights(t, testadapter.Access{Default: "denied", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: denied, Decision: "denied", ReasonCode: "personal_acl"},
		{UserID: e.memberID.String(), Decision: "allowed"},
		{UserID: e.adminID.String(), Decision: "allowed"},
	}})
	e.clock.Advance(61 * time.Second)
	rec := e.do(t, e.member, http.MethodGet, path(epic), nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	limited := decode[openapi.TaskDetail](t, rec).Epic
	require.NotNil(t, limited)
	assert.True(t, limited.AccessLimited)
	assert.ElementsMatch(t, []uuid.UUID{ids[current], ids[child]}, slicesCollectEpicIDs(limited.Members))
	for _, native := range []string{denied, deniedChild} {
		assert.NotContains(t, rec.Body.String(), ids[native].String())
		assert.NotContains(t, rec.Body.String(), "PA-"+native)
	}
}

func slicesCollectEpicIDs(members []openapi.TaskEpicMember) []uuid.UUID {
	ids := make([]uuid.UUID, len(members))
	for i := range members {
		ids[i] = members[i].Task.Id
	}
	return ids
}
