package app

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskViews_AgingDrilldownPinsVisibleWorkflowAcrossPages(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.link(t, _otherSub, "demo-person-02")
	created := e.clock.Now().Add(-7*24*time.Hour + 2*time.Second)
	newTask := func(native, status string, at time.Time) *envelope.Record {
		key := "PA-" + native
		return mrRecord(t, "task", native, "", "aging-v1", envelope.TaskV1{
			ProjectNativeId: "10000", TaskKey: &key, Title: &key, TypeNativeId: "10001", StatusNativeId: status, CreatedAt: at,
		})
	}
	e.collect(t, jiraTasks("10000"), newTask("38001", "3", created), newTask("38002", "3", created),
		newTask("38003", "3", created), newTask("38004", "3", created), newTask("38005", "Vendor decision", created),
		newTask("38006", "3", time.Date(2025, 12, 1, 0, 0, 0, 0, time.UTC)))
	blockedAt := created.Add(time.Hour)
	block := mrRecord(t, "task_event", "aging-blocked", "38004", "aging-blocked", envelope.TaskEventV1{
		TaskNativeId: "38004", EventKind: envelope.TaskEventV1EventKindFieldChange, FieldNativeId: ptr("customfield_10020"), AfterValue: ptr("Impediment"),
	})
	block.RecordClass, block.EventTime = "event", &blockedAt
	e.collect(t, jiraEvents("10000"), block)
	secure := uuid.UUID(e.objectID(t, "task", "38003"))
	_, err := e.owner.Exec(t.Context(), "UPDATE normalize.source_object SET restricted = true WHERE id = $1", secure)
	require.NoError(t, err)
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: "38003", Decision: "denied", ReasonCode: "security_level"},
	}})

	q := url.Values{"project_id": {e.project.String()}, "work_aging": {"true"}, "limit": {"1"}}
	first := taskPage(t, e.loginEnv, e.member, q)
	require.Len(t, first.Data, 1)
	require.True(t, first.AccessLimited)
	aging := first.WorkAging
	require.NotNil(t, aging)
	require.Len(t, aging.Cells, 15)
	assert.Equal(t, time.UTC, aging.AsOf.Location())
	counts := map[[2]string]int{}
	for _, cell := range aging.Cells {
		counts[[2]string{string(cell.Stage), string(cell.Band)}] = cell.Count
	}
	require.Equal(t, 2, counts[[2]string{"active", "under_7d"}])
	require.Equal(t, 1, counts[[2]string{"blocked", "under_7d"}])
	require.Positive(t, counts[[2]string{"active", "unknown"}])
	assert.Contains(t, aging.UnmappedStatuses, openapi.TaskAgingStatusCount{Name: "Vendor decision", Count: 1})
	q.Del("work_aging")
	q.Set("aging_stage", "active")
	q.Set("age_band", "under_7d")
	q.Set("aging_snapshot", aging.Snapshot)
	e.clock.Advance(3 * time.Second)
	page := taskPage(t, e.loginEnv, e.member, q)
	require.Len(t, page.Data, 1)
	require.NotNil(t, page.NextCursor)
	q.Set("cursor", *page.NextCursor)
	last := taskPage(t, e.loginEnv, e.member, q)
	require.Len(t, last.Data, 1)
	assert.Nil(t, last.NextCursor)
	assert.ElementsMatch(t, []string{"PA-38001", "PA-38002"}, []string{*page.Data[0].Key, *last.Data[0].Key})
	assert.NotContains(t, append(taskPageIDs(page), taskPageIDs(last)...), secure)
	q.Set("age_band", "days_7_13")
	assert.Equal(t, http.StatusBadRequest, e.do(t, e.member, http.MethodGet, _tasksPath+"?"+q.Encode(), nil).Code)
	q.Del("cursor")
	q.Set("age_band", "under_7d")
	assert.Equal(t, http.StatusBadRequest, e.do(t, e.admin, http.MethodGet, _tasksPath+"?"+q.Encode(), nil).Code)
	q.Del("aging_snapshot")
	assert.Empty(t, taskPage(t, e.loginEnv, e.member, q).Data)
}
