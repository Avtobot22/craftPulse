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

func TestTaskViews_DescriptionAndSourceRelationsRespectPersonalAccess(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, false)
	e.link(t, _otherSub, "demo-person-02")
	const public, private, missing = "36011", "36012", "36013"
	const description = "После повторного callback оператор видит две попытки.\nПриёмка: в сверке видна одна проводка."
	const oldText = "Текст удалённой версии задачи"
	const privateTitle = "Закрытый тестовый возврат"
	const privateDescription = "Внутренние детали закрытого возврата"
	const privateRelation = "Блокируется проверкой возврата"
	taskRecord := func(native, key, title, body, revision string, updated time.Time) envelope.TaskV1 {
		return envelope.TaskV1{
			ProjectNativeId: "10000", TaskKey: &key, Title: &title, Description: &body,
			DescriptionDocument: &[]envelope.TaskDescriptionNode{{Kind: "paragraph", Depth: 0}, {Kind: "text", Text: &body, Depth: 1}},
			TypeNativeId:        "10001", StatusNativeId: "3", CreatedAt: e.day(0), UpdatedAt: &updated, Version: &revision,
		}
	}
	current := taskRecord(public, "PA-36011", "Повторный callback", description, "2", e.day(2))
	current.RelatedTasks = new([]envelope.TaskRelatedV1{
		{TaskNativeId: private, Label: privateRelation},
		{TaskNativeId: missing, Label: "Связь с ещё неизвестной задачей"},
	})
	other := taskRecord(private, "PA-36012", privateTitle, privateDescription, "1", e.day(1))
	other.Restriction = new("private-refunds")
	old := taskRecord(public, "PA-36011", "Повторный callback", oldText, "1", e.day(1))
	e.collect(t, jiraTasks("10000"), mrRecord(t, "task", public, "", "old-description", old))
	e.collect(t, jiraTasks("10000"), mrRecord(t, "task", public, "", "new-description", current),
		mrRecord(t, "task", private, "", "private-task", other))
	event := func(kind envelope.TaskEventV1EventKind, field, value string) *envelope.Record {
		rec := mrRecord(t, "task_event", "83010/"+field, public, "83010", envelope.TaskEventV1{
			TaskNativeId: public, EventKind: kind, FieldNativeId: &field, BeforeValue: &value,
		})
		rec.EventTime = new(e.day(2))
		rec.RecordClass = envelope.RecordRecordClassEvent
		return rec
	}
	e.collect(t, manifestOf(envelope.ManifestSchemaIdTaskEvents, envelope.SourceProviderJiraCloud, _jiraInstance, "10000"),
		event(envelope.TaskEventV1EventKindFieldChange, "description", oldText),
		event(envelope.TaskEventV1EventKindLinkChange, "issuelinks", "PA-36012"),
		event(envelope.TaskEventV1EventKindFieldChange, "IssueParentAssociation", private))
	var taskID, relatedID uuid.UUID
	for native, id := range map[string]*uuid.UUID{public: &taskID, private: &relatedID} {
		require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM normalize.source_object
 WHERE organization_id = $1 AND instance_id = $2 AND object_kind = 'task' AND native_id = $3`, uuid.UUID(e.orgID), e.instance, native).Scan(id))
	}
	path, relatedPath := _tasksPath+"/"+taskID.String(), _tasksPath+"/"+relatedID.String()
	visible := decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.member, path, "TaskDetail"))
	assert.Equal(t, new(description), visible.Description)
	require.NotNil(t, visible.DescriptionDocument)
	require.Len(t, *visible.DescriptionDocument, 2)
	assert.Equal(t, new(description), (*visible.DescriptionDocument)[1].Text)
	require.NotNil(t, visible.RelatedTasks)
	require.Len(t, *visible.RelatedTasks, 1)
	linked := (*visible.RelatedTasks)[0]
	assert.Equal(t, privateRelation, linked.Label)
	assert.Equal(t, relatedID, linked.To.Id)
	assert.Equal(t, new(privateTitle), linked.To.Title)
	require.NotNil(t, linked.To.SourceUrl)
	assert.Contains(t, *linked.To.SourceUrl, "/browse/PA-36012")
	assert.Equal(t, new(privateDescription), decode[openapi.TaskDetail](t, codeRead(t, e.loginEnv, e.member, relatedPath, "TaskDetail")).Description)

	e.rights(t, testadapter.Access{Default: "denied", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: private, Decision: "denied", ReasonCode: "security_level"},
		{UserID: e.memberID.String(), Decision: "allowed"},
		{UserID: e.adminID.String(), Decision: "allowed"},
	}})
	e.clock.Advance(61 * time.Second)
	limited := codeRead(t, e.loginEnv, e.member, path, "TaskDetail")
	remaining := decode[openapi.TaskDetail](t, limited)
	assert.Equal(t, new(description), remaining.Description)
	assert.Nil(t, remaining.RelatedTasks)
	assert.Contains(t, remaining.Redactions, "links")
	history := codeRead(t, e.loginEnv, e.member, path+"/events", "TimelinePage")
	for _, marker := range []string{private, privateTitle, privateDescription, privateRelation, relatedID.String(), oldText} {
		assert.NotContains(t, limited.Body.String(), marker)
		assert.NotContains(t, history.Body.String(), marker)
	}
	events := decode[openapi.TimelinePage](t, history).Data
	assert.True(t, slices.ContainsFunc(events, func(event openapi.TimelineEvent) bool {
		return event.Field != nil && *event.Field == "description" && event.BeforeValue == nil && event.AfterValue == nil
	}))
	assert.True(t, slices.ContainsFunc(events, func(event openapi.TimelineEvent) bool {
		return event.Field != nil && *event.Field == "IssueParentAssociation" && event.BeforeValue == nil && event.AfterValue == nil
	}))
	assert.True(t, slices.ContainsFunc(events, func(event openapi.TimelineEvent) bool {
		return event.EventKind == "link_change" && event.BeforeValue == nil && event.AfterValue == nil
	}))
	denied := e.do(t, e.member, http.MethodGet, relatedPath, nil)
	assert.Equal(t, http.StatusNotFound, denied.Code)
	assert.NotContains(t, denied.Body.String(), privateDescription)
}
