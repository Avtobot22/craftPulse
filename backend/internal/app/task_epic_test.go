package app

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/adapterapi"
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

func TestTaskEpicUsesVerifiedArchiveAtHistoricalCut(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, false)
	const instance, root, child = "epic-archive.example.test", "ARC-1", "ARC-2"
	project := entity.ID(e.project)
	from, to := e.day(-1), e.day(24)
	created, closed := e.day(0), e.day(2)
	caller, err := adapterapi.NewCaller(adapterapi.Config{Resolver: mapResolver{}})
	require.NoError(t, err)
	conn, err := newConnect(e.app, e.keyring, caller, e.clock)
	require.NoError(t, err)
	orgs, _, err := newOrgAccess(e.app, e.clock, conn, nil)
	require.NoError(t, err)
	intake, err := newIngest(e.app, sharedStore(t), conn, e.connectionsEnv.rights, orgs, e.clock, prometheus.NewRegistry())
	require.NoError(t, err)
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	importRecords := func(manifest *envelope.Manifest, records ...*envelope.Record) entity.Receipt {
		t.Helper()
		form := entity.ImportFile{
			ProjectID: project, SchemaID: string(manifest.SchemaId), SchemaVersion: "1",
			InstanceKey: instance, Provider: entity.ProviderUniversal,
		}
		if manifest.SchemaId == envelope.ManifestSchemaIdTaskEvents {
			form.Format, form.Content = entity.ImportArchive, pack(t, manifest, records...)
		} else {
			content, encodeErr := json.Marshal(records)
			require.NoError(t, encodeErr)
			form.Format, form.Content = entity.ImportJSON, content
		}
		receipt, err := intake.Import(t.Context(), admin, form)
		require.NoError(t, err)
		require.NoError(t, intake.ProcessPackage(t.Context(), e.orgID, receipt.ID))
		e.settle(t)
		final, err := intake.Receipt(t.Context(), admin, receipt.ID)
		require.NoError(t, err)
		require.Equal(t, entity.ReceiptAccepted, final.Status)
		return final
	}
	snapshot := func(key, issueType, status string, parent *string) *envelope.Record {
		return mrRecord(t, "task", key, "", "archived",
			envelope.TaskV1{
				ProjectNativeId: e.project.String(), TaskKey: &key, Title: &key, TypeNativeId: issueType,
				StatusNativeId: status, CreatedAt: created, UpdatedAt: &closed, ParentNativeId: parent,
			})
	}
	source := importRecords(manifestOf(envelope.ManifestSchemaIdTasks, envelope.SourceProviderUniversal, instance, e.project.String()),
		dictionaryRecord(t, "task_status", "open", envelope.TaskStatusV1{Name: "В работе", Category: "indeterminate"}),
		dictionaryRecord(t, "task_status", "done", envelope.TaskStatusV1{Name: "Готово", Category: "done"}),
		snapshot(root, "Epic", "open", nil), snapshot(child, "Story", "done", new(root)))
	change := func(key, field string, at time.Time, before, after *string) *envelope.Record {
		value := envelope.TaskEventV1{TaskNativeId: child, EventKind: envelope.TaskEventV1EventKindFieldChange, FieldNativeId: new(field), BeforeValue: before, AfterValue: after}
		rec := mrRecord(t, "task_event", key, child, "source", value)
		rec.EventTime, rec.RecordClass = &at, envelope.RecordRecordClassEvent
		return rec
	}
	m := manifestOf(envelope.ManifestSchemaIdTaskEvents, envelope.SourceProviderUniversal, instance, e.project.String())
	m.Period, m.Selection.TotalCount = envelope.Period{From: &from, To: &to}, new(3)
	createdFact := mrRecord(t, "task_event", "arc-created", child, "source", envelope.TaskEventV1{TaskNativeId: child, EventKind: "created"})
	createdFact.EventTime, createdFact.RecordClass = &created, envelope.RecordRecordClassEvent
	importRecords(m, createdFact, change("arc-link", "IssueParentAssociation", created, nil, new(root)),
		change("arc-status", "status", closed, new("open"), new("done")))
	var id uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM normalize.source_object
 WHERE organization_id = $1 AND instance_id = $2 AND object_kind = 'task' AND native_id = $3`, uuid.UUID(e.orgID), uuid.UUID(*source.SourceInstanceID), root).Scan(&id))
	detail := decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.member, _tasksPath+"/"+id.String(), "TaskDetail"))
	require.NotNil(t, detail.Epic)
	require.NotNil(t, detail.Epic.Flow)
	assert.True(t, detail.Epic.Flow.Partial)
	var proved *openapi.TaskEpicFlowPeriod
	for i := range detail.Epic.Flow.Weeks {
		week := &detail.Epic.Flow.Weeks[i]
		if !week.From.Before(created) && week.To.Before(to) && week.Done != nil && *week.Done == 1 {
			proved = week
			break
		}
	}
	require.NotNil(t, proved, "normalized archive establishes a completed historical child")
	assert.Equal(t, new(1), proved.Scope)
	require.NotNil(t, proved.SnapshotMembers)
	require.Len(t, *proved.SnapshotMembers, 1)
	assert.Equal(t, new(child), (*proved.SnapshotMembers)[0].Task.DisplayKey)
	assert.True(t, (*proved.SnapshotMembers)[0].Done)
	assert.Nil(t, (*proved.SnapshotMembers)[0].TerminalWithoutDelivery)
	childPath := _tasksPath + "/" + (*proved.SnapshotMembers)[0].Task.Id.String()
	history := decode[openapi.TimelinePage](t, codeRead(t, e.loginEnv, e.member, childPath+"/events", "TimelinePage"))
	createdIndex := slices.IndexFunc(history.Data, func(row openapi.TimelineEvent) bool { return row.EventKind == "created" })
	require.NotEqual(t, -1, createdIndex)
	assert.True(t, slices.ContainsFunc(detail.Epic.Flow.Weeks, func(week openapi.TaskEpicFlowPeriod) bool {
		return slices.ContainsFunc(week.Events, func(event openapi.TaskEpicFlowEvent) bool {
			return string(event.Kind) == "created" && event.EventId != nil && *event.EventId == history.Data[createdIndex].Id
		})
	}))
	current := detail.Epic.Flow.Weeks[len(detail.Epic.Flow.Weeks)-1]
	assert.Nil(t, current.Scope, "the latest checkpoint is beyond the import and no newer source state was supplied")
	assert.Nil(t, current.Done)
}
