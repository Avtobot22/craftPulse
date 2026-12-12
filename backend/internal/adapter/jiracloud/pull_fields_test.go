package jiracloud

import (
	"encoding/json"
	"testing"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestJiraPullRequestField(t *testing.T) {
	t.Parallel()
	var issue jiraIssue
	err := json.Unmarshal([]byte(`{"names":{"customfield_10":"GitHub Pull Requests","customfield_11":"Delivery PRs"},"fields":{
"customfield_10":{"type":"doc","content":[{"type":"paragraph","content":[
 {"type":"text","text":"https://Hub.Example/Acme/Client/pull/42"},
 {"type":"inlineCard","attrs":{"url":"https://hub.example/acme/client/pull/42"}},
 {"type":"text","text":"https://hub.example/a/wrong/pull/9","marks":[{"type":"link","attrs":{"href":"https://hub.example/B/Server/pull/3"}}]},
 {"type":"text","text":"https://user@hub.example/a/b/pull/1 https://hub.example/a/b/issues/42 https://hub.example/a/b/pull/2/diff"}
]}]},
"customfield_11":"https://hub.example/other/repo/pull/7\nhttps://hub.example/other/repo/pull/08"}}`), &issue)
	if err != nil {
		t.Fatal(err)
	}
	check := func(selector string, id string, urls ...string) {
		t.Helper()
		fields := map[string]*string{}
		if err := issue.pullRequestFields(fields, selector); err != nil {
			t.Fatal(err)
		}
		if len(fields) != len(urls) {
			t.Fatalf("selector %q: got %d references, want %d", selector, len(fields), len(urls))
		}
		for _, u := range urls {
			v := fields[envelope.JiraPullFieldPrefix+u]
			if v == nil || *v != id {
				t.Errorf("missing reference %s from %s", u, id)
			}
		}
	}
	check("", "customfield_10", "https://hub.example/acme/client/pull/42", "https://hub.example/b/server/pull/3")
	check("Delivery PRs", "customfield_11", "https://hub.example/other/repo/pull/7")
	issue.Names["customfield_11"] = "GitHub Pull Requests"
	if issue.pullRequestFields(map[string]*string{}, "GitHub Pull Requests") == nil {
		t.Fatal("expected ambiguous field name")
	}
	check("customfield_11", "customfield_11", "https://hub.example/other/repo/pull/7")
	issue.Fields.raw["customfield_11"] = json.RawMessage("null")
	check("customfield_11", "customfield_11")
}
