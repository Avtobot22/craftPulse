package app

import (
	"net/http"
	"net/url"
	"testing"

	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskViews_ProjectEpicPagesRespectHierarchyAndAccess(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.link(t, _otherSub, "demo-person-02")
	record := func(native, level string, restricted bool) *envelope.Record {
		key := "PA-" + native
		task := envelope.TaskV1{
			ProjectNativeId: "10000", TaskKey: &key, Title: new("Epic"), TypeNativeId: "10001",
			StatusNativeId: "3", CreatedAt: e.day(0), RawFields: &map[string]*string{"issuetype.hierarchyLevel": &level},
		}
		if restricted {
			task.Restriction = new("internal")
		}
		return mrRecord(t, "task", native, "", "hierarchy-v1", task)
	}
	e.collect(t, jiraTasks("10000"), record("39001", "0", false), record("39002", "1", false),
		record("39003", "1", false), record("39004", "2", false), record("39005", "1", true))
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{
		{UserID: e.memberID.String(), ItemKind: "object", NativeID: "39005", Decision: "denied", ReasonCode: "security_level"},
	}})
	query := url.Values{"project_id": {e.project.String()}, "epics_only": {"true"}, "limit": {"1"}}
	first := taskPage(t, e.loginEnv, e.member, query)
	require.Len(t, first.Data, 1)
	require.NotNil(t, first.NextCursor)
	query.Set("cursor", *first.NextCursor)
	second := taskPage(t, e.loginEnv, e.member, query)
	require.Len(t, second.Data, 1)
	require.ElementsMatch(t, []string{"PA-39002", "PA-39003"}, []string{*first.Data[0].Key, *second.Data[0].Key})
	require.Nil(t, second.NextCursor)
	query.Del("epics_only")
	require.Equal(t, http.StatusBadRequest, e.do(t, e.member, http.MethodGet, _tasksPath+"?"+query.Encode(), nil).Code)
}
