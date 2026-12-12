package app

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestJiraGitHubPullFieldLinks(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	tracker := linkedTask(t, e, "jira.pull.test", "1", "CP-1")
	bindLinkArea(t, e, tracker)
	m := githubManifest(envelope.ManifestSchemaIdMergeRequests, "42")
	repoURL := "https://github.com/TestOrg/Backend"
	repository := mrRecord(t, "repository", "42", "", "r1", envelope.RepositoryV1{Path: "TestOrg/Backend", Name: "Backend", WebUrl: repoURL, Visibility: envelope.RepositoryV1VisibilityPrivate, UpdatedAt: &_t1})
	receipt := e.imported(t, e.admin, pack(t, m, repository))
	e.drain(t)
	bindLinkArea(t, e, mrArea(t, e, receipt, "42"))

	issue := func(site, native, key, revision string, at time.Time, raw map[string]string) {
		t.Helper()
		manifest := importManifest("1")
		manifest.Source.InstanceKey = site
		record := task(t, native, "Delivery", revision)
		var p map[string]any
		require.NoError(t, json.Unmarshal(record.Payload, &p))
		p["task_key"], p["raw_fields"], p["updated_at"] = key, raw, at
		record.Payload = mustMarshal(t, p)
		e.imported(t, e.admin, pack(t, manifest, record))
		e.drain(t)
	}
	const explicit = "link_type='task_mr' AND status='confirmed' AND method='source_explicit' AND superseded_seq IS NULL"
	const pr = "https://github.com/testorg/backend/pull/12"
	fieldLink := map[string]string{envelope.JiraPullFieldPrefix + pr: "customfield_90001"}
	panelLink := map[string]string{envelope.JiraPullFieldPrefix + pr: envelope.JiraDevelopmentSource}
	issue("jira.pull.test", "2", "CP-2", "v1", _t1, fieldLink)
	issue("jira.pull.test", "3", "CP-3", "v1", _t1, map[string]string{envelope.JiraPullFieldPrefix + "https://github.com/testorg/other/pull/12": envelope.JiraDevelopmentSource})
	issue("jira.other.test", "2", "CP-2", "v1", _t1, fieldLink) // Same key and URL, outside this project.
	require.Zero(t, linkCandidateCount(t, e, explicit))
	e.imported(t, e.admin, pack(t, m, githubPR(t, "95001", "42", "v1", false, nil)))
	e.drain(t)
	require.Equal(t, 1, linkCandidateCount(t, e, explicit))
	var evidence string
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT evidence::text FROM link.edge WHERE "+explicit+" LIMIT 1").Scan(&evidence))
	require.JSONEq(t, `{"origin":"jira_pull_request_field","field":"customfield_90001","fragment":"https://github.com/testorg/backend/pull/12"}`, evidence)
	issue("jira.pull.test", "4", "CP-4", "v1", _t1, panelLink)
	const development = explicit + " AND evidence->>'origin'='jira_development'"
	require.Equal(t, 1, linkCandidateCount(t, e, development))
	require.Equal(t, 2, linkCandidateCount(t, e, explicit))

	issue("jira.pull.test", "4", "CP-4", "v2", _t2, map[string]string{
		envelope.JiraDevelopmentReadState: "unavailable", envelope.JiraPullFieldPrefix + pr: "customfield_90001",
	})
	issue("jira.pull.test", "4", "CP-4", "v2b", _t2.Add(time.Minute), map[string]string{envelope.JiraDevelopmentReadState: "unavailable"})
	require.Equal(t, 1, linkCandidateCount(t, e, development))
	issue("jira.pull.test", "2", "CP-2", "v2", _t2, map[string]string{})
	require.Equal(t, 1, linkCandidateCount(t, e, explicit))
	issue("jira.pull.test", "2", "CP-2", "older", _t1.Add(-time.Hour), fieldLink)
	require.Equal(t, 1, linkCandidateCount(t, e, explicit))
	require.Equal(t, 1, linkCandidateCount(t, e, "method='source_explicit' AND superseded_seq IS NOT NULL"))
	issue("jira.pull.test", "4", "CP-4", "v3", _t2.Add(time.Hour), map[string]string{})
	require.Zero(t, linkCandidateCount(t, e, explicit))
}
