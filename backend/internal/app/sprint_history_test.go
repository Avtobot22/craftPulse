package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/adapterapi"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestSprintHistoryImportReplayAndProjectAPI(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.grantManager(t)
	from := e.clock.Now().Add(-30 * 24 * time.Hour).Truncate(time.Second)
	due, closed := from.Add(13*24*time.Hour), from.Add(14*24*time.Hour)
	const archive = "tt-contract-sprint-history"
	form := importForm(e.project, "1")
	form["source_provider"], form["source_instance_key"] = "universal", archive
	caller, err := adapterapi.NewCaller(adapterapi.Config{Resolver: mapResolver{}})
	require.NoError(t, err)
	conn, err := newConnect(e.app, e.keyring, caller, e.clock)
	require.NoError(t, err)
	orgs, _, err := newOrgAccess(e.app, e.clock, conn, nil)
	require.NoError(t, err)
	uc, err := newIngest(e.app, sharedStore(t), conn, e.connectionsEnv.rights, orgs, e.clock, prometheus.NewRegistry())
	require.NoError(t, err)
	importer := &importsEnv{loginEnv: e.loginEnv, uc: uc, admin: e.admin, project: e.project}
	upload := func(schema string, records ...*envelope.Record) (acceptedBody, receiptBody) {
		t.Helper()
		form["schema_id"] = schema
		body, err := json.Marshal(records)
		require.NoError(t, err)
		a, r := importer.imported(t, e.admin, form, "application/json", body)
		e.settle(t)
		return a, r
	}

	var taskRecords []*envelope.Record
	for i := 1; i <= 12; i++ {
		id := fmt.Sprintf("TT-%02d", i)
		taskRecords = append(taskRecords, mrRecord(t, "task", id, "", "1", envelope.TaskV1{
			ProjectNativeId: e.project.String(), TaskKey: &id, Title: new("Refund case " + id), TypeNativeId: "task",
			StatusNativeId: "open", CreatedAt: from.Add(-time.Hour),
		}))
	}
	_, tasks := upload("tasks", taskRecords...)
	require.Equal(t, "accepted", tasks.Status)
	team := newSprintTeam(t, e)
	main := sprintMetadata(t, "tt-board-a", "one", from, due, closed, &team, true)
	shiftedDue := closed.Add(14 * 24 * time.Hour)
	incomplete := sprintMetadata(t, "tt-board-b", "incomplete", closed, shiftedDue, shiftedDue.Add(2*time.Hour), nil, false)
	var records []*envelope.Record
	records = append(records, main, incomplete)
	for i := 1; i <= 12; i++ {
		id := fmt.Sprintf("TT-%02d", i)
		assigned := from
		if i >= 11 {
			assigned = from.Add(time.Hour)
		}
		records = append(records, sprintHistoryEvent(t, "tt-board-a", "one", id, "initial", "added", "open", assigned))
		if i <= 6 || i >= 11 {
			records = append(records, sprintHistoryEvent(t, "tt-board-a", "one", id, "done", "status", "completed", closed))
		}
	}
	records = append(records, sprintHistoryEvent(t, "tt-board-a", "one", "TT-09", "removed", "removed", "", from.Add(time.Hour)))
	_, imported := upload("sprints", records...)
	require.Equal(t, "accepted", imported.Status)
	base := "/api/v1/projects/" + e.project.String() + "/sprints"
	read := func(path string) openapi.SprintPage {
		t.Helper()
		return decode[openapi.SprintPage](t, codeRead(t, e.loginEnv, e.admin, path, "SprintPage"))
	}
	readTeam := func() openapi.SprintDetail {
		t.Helper()
		page := read(base + "?team_id=" + team.String())
		require.Len(t, page.Data, 1)
		return page.Data[0]
	}
	initial := readTeam()
	require.Equal(t, new(6), initial.Metrics.Completed)
	require.Equal(t, "tt-board-a", initial.BoardId)
	require.Equal(t, &team, initial.TeamId)
	require.Equal(t, new("Интеграции и сверка"), initial.TeamName)
	require.Equal(t, imported.ID, initial.ReceiptId)
	require.Len(t, initial.Tasks, 12)

	late := sprintHistoryEvent(t, "tt-board-a", "one", "TT-07", "late", "status", "completed", due.Add(-time.Hour))
	_, receivedLate := upload("sprints", late)
	require.Equal(t, "accepted", receivedLate.Status)
	updated := readTeam()
	require.Equal(t, initial.Id, updated.Id)
	require.Equal(t, new(10), updated.Metrics.Planned)
	require.Equal(t, new(7), updated.Metrics.Completed)
	require.Equal(t, new(3), updated.Metrics.Remaining)
	require.Equal(t, new(2), updated.Metrics.AddedCompleted)
	require.Equal(t, new(1), updated.Metrics.RemovedTasks)
	require.Equal(t, new(0.7), updated.Metrics.CompletionRatio)
	require.Equal(t, new(0.3), updated.Metrics.RemainingRatio)
	detail := decode[openapi.SprintDetail](t, codeRead(t, e.loginEnv, e.admin, "/api/v1/sprints/"+initial.Id.String(), "SprintDetail"))
	require.Equal(t, updated, detail)
	codeRead(t, e.loginEnv, e.admin, _tasksPath+"/"+detail.Tasks[0].TaskId.String(), "TaskDetail")
	require.Contains(t, sprintEventReceipts(updated), receivedLate.ID)

	duplicate, _ := upload("sprints", records...)
	require.Equal(t, "duplicate", duplicate.Status)
	require.Equal(t, &imported.ID, duplicate.DuplicateOf)
	require.Equal(t, updated, readTeam())
	page := read(base)
	require.Len(t, page.Data, 2)
	require.Equal(t, "plan_unconfirmed", *page.Data[0].CoverageReason)
	require.Nil(t, page.Data[0].Metrics.CompletionRatio)
	require.NotEqual(t, page.Data[0].Id, page.Data[1].Id, "same names on different boards retain their identities")

	// The second board starts a day after the next calendar interval starts.
	// The previous board closes one day into that interval.
	dateQuery := url.Values{
		"from": {due.Format(time.RFC3339)},
		"to":   {due.Add(14 * 24 * time.Hour).Format(time.RFC3339)},
	}
	require.Len(t, read(base+"?"+dateQuery.Encode()).Data, 2)
	dateQuery.Set("alignment", "planned_midpoint")
	aligned := read(base + "?" + dateQuery.Encode())
	require.Len(t, aligned.Data, 1)
	require.Equal(t, "tt-board-b", aligned.Data[0].BoardId)
	require.Equal(t, http.StatusBadRequest, e.do(t, e.admin, http.MethodGet, base+"?alignment=planned_midpoint", nil).Code)
}

func newSprintTeam(t *testing.T, e *reportEnv) uuid.UUID {
	t.Helper()
	team := uuid.New()
	org := uuid.UUID(e.orgID)
	_, err := e.owner.Exec(t.Context(), "INSERT INTO org.team(organization_id,id,name,status,created_at) VALUES ($1,$2,'Интеграции и сверка','active',$3)", org, team, e.clock.Now())
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), `INSERT INTO org.team_project (organization_id,team_id,project_id,valid,known_seq)
VALUES ($1,$2,$3,tstzrange($4,NULL,'[)'),1)`, org, team, e.project, e.clock.Now())
	require.NoError(t, err)
	return team
}

func sprintMetadata(t *testing.T, board, id string, start, due, closed time.Time, team *uuid.UUID, complete bool) *envelope.Record {
	t.Helper()
	return mrRecord(t, "sprint", id, board, "1", envelope.SprintV1{
		Name: "Итерация возвратов", State: "closed", StartAt: &start, PlannedEndAt: &due, ClosedAt: &closed,
		PlanComplete: complete, HistoryThrough: &closed, TeamId: team, Timezone: new("Europe/Moscow"),
	})
}

func sprintHistoryEvent(t *testing.T, board, sprint, task, id, kind, status string, at time.Time) *envelope.Record {
	t.Helper()
	payload := envelope.SprintEventV1{SprintId: sprint, TaskNativeId: task, Kind: envelope.SprintEventV1Kind(kind), Sequence: 1}
	if status != "" {
		payload.Status = new(envelope.SprintEventV1Status(status))
	}
	row := mrRecord(t, "sprint_event", sprint+"/"+task+"/"+id, board, "1", payload)
	row.RecordClass, row.EventTime = envelope.RecordRecordClassEvent, &at
	return row
}

func TestSprintConnectorMasksDeniedBoardsAndTasks(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.link(t, _otherSub, "demo-person-02")
	const board, closedBoard, native, denied = "54321", "54322", "20004", "20002"
	when := e.clock.Now().Truncate(time.Second)
	from, due := when.Add(-time.Hour), when.Add(24*time.Hour)
	meta := func(board string, count int) *envelope.Record {
		return mrRecord(t, "sprint", "one", board, "1", envelope.SprintV1{
			Name: "Board " + board, State: "active", StartAt: &from, PlannedEndAt: &due, SnapshotAt: &when, SnapshotMembers: &count,
		})
	}
	m := manifestOf(envelope.ManifestSchemaIdSprints, envelope.SourceProviderJiraCloud, _jiraInstance, "10000")
	m.Completeness = envelope.ManifestCompletenessPartial
	e.collect(t, m, meta(board, 2), meta(closedBoard, 0),
		sprintHistoryEvent(t, board, "one", native, "seen", "observed", "", when))
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: denied, Decision: "denied", ReasonCode: "issue_security"},
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: closedBoard, Decision: "denied", ReasonCode: "board_security"},
	}})
	path := "/api/v1/projects/" + e.project.String() + "/sprints"
	before := decode[openapi.SprintPage](t, codeRead(t, e.loginEnv, e.member, path, "SprintPage"))
	require.Len(t, before.Data, 1)
	require.Empty(t, before.Data[0].Tasks)
	require.Empty(t, before.Data[0].Events)
	require.Equal(t, new("snapshot_incomplete"), before.Data[0].CoverageReason)

	// A member page committed before the final metadata page can normalize after it.
	e.collect(t, m, sprintHistoryEvent(t, board, "one", denied, "seen", "observed", "", when))
	rec := e.do(t, e.member, http.MethodGet, path, nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	page := decode[openapi.SprintPage](t, rec)
	require.True(t, page.AccessLimited)
	require.Len(t, page.Data, 1)
	require.Len(t, page.Data[0].Tasks, 1)
	require.Len(t, page.Data[0].Events, 1)
	require.Empty(t, page.Data[0].Points)
	require.Nil(t, page.Data[0].Metrics.Planned)
	require.NotContains(t, rec.Body.String(), closedBoard)
	require.NotContains(t, rec.Body.String(), denied)
}

func sprintEventReceipts(s openapi.SprintDetail) []uuid.UUID {
	ids := make([]uuid.UUID, len(s.Events))
	for i, e := range s.Events {
		ids[i] = e.ReceiptId
	}
	return ids
}
