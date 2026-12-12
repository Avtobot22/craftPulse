package jiracloud

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestIssueDescription(t *testing.T) {
	t.Parallel()
	adf := json.RawMessage(`{
  "type":"doc","version":1,"content":[
    {"type":"heading","content":[{"type":"text","text":"Как воспроизвести"}]},
    {"type":"paragraph","content":[{"type":"text","text":"Платёж принят"},{"type":"hardBreak"},
      {"type":"text","text":"Открыть <b>заявку</b>","marks":[{"type":"link","attrs":{"href":"https://private.invalid"}}]}]},
    {"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Повторить callback"}]}]}]},
    {"type":"mediaSingle","content":[{"type":"media","attrs":{"id":"attachment-private-id"}}]}
  ]}`)
	want := "Как воспроизвести\nПлатёж принят\nОткрыть <b>заявку</b>\n• Повторить callback"
	if got := issueDescription(adf); got == nil || *got != want {
		t.Errorf("description does not match %q", want)
	}
	for _, empty := range []string{`null`, `{"type":"paragraph","text":"malformed root"}`, `{"type":"doc","version":1,"content":[]}`} {
		if got := issueDescription(json.RawMessage(empty)); got != nil {
			t.Errorf("description for %s = %q, want no description", empty, *got)
		}
	}
	long, err := json.Marshal(strings.Repeat("я", _descriptionLimit+1))
	if err != nil {
		t.Fatal(err)
	}
	if got := issueDescription(long); got == nil || *got != strings.Repeat("я", _descriptionLimit) {
		t.Errorf("description did not truncate to %d characters", _descriptionLimit)
	}
}

func TestJiraDocumentKeepsStructureAndSafeLinks(t *testing.T) {
	t.Parallel()
	raw := json.RawMessage(`{"type":"doc","content":[
 {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"Приёмка"}]},
 {"type":"taskList","content":[{"type":"taskItem","attrs":{"state":"DONE"},"content":[{"type":"text","text":"CP-72","marks":[{"type":"link","attrs":{"href":"https://jira.example/browse/CP-72"}}]}]}]},
 {"type":"media","attrs":{"id":"private-id"}},
 {"type":"paragraph","content":[{"type":"text","text":"текст","marks":[{"type":"link","attrs":{"href":"javascript:alert(1)"}}]}]}]}`)
	got := richDescription(raw)
	if got == nil {
		t.Fatal("missing source document")
	}
	kinds := []string{"heading", "text", "checklist", "check", "link", "text", "paragraph", "text"}
	if len(*got) != len(kinds) {
		t.Fatalf("unexpected document: %+v", *got)
	}
	for i, node := range *got {
		if string(node.Kind) != kinds[i] {
			t.Fatalf("node %d: %s", i, node.Kind)
		}
	}
	if *(*got)[0].Level != 3 || !*(*got)[3].Checked || *(*got)[4].Href != "https://jira.example/browse/CP-72" || (*got)[5].Depth != 3 {
		t.Fatal("lost formatting")
	}
}

func TestJiraPresentationUsesNativeFields(t *testing.T) {
	t.Parallel()
	var issue jiraIssue
	if err := json.Unmarshal([]byte(`{"names":{"customfield_99":"Дата начала"},"schema":{"customfield_99":{"custom":"com.atlassian.jira.plugin.system.customfieldtypes:datepicker"}},"fields":{"customfield_99":"2026-11-18","duedate":"2026-11-24","reporter":{"displayName":"Автор"},"components":[{"name":"Frontend"}],"labels":["type:epic"]}}`), &issue); err != nil {
		t.Fatal(err)
	}
	fields := map[string]*string{}
	issue.presentationFields(fields)
	for key, want := range map[string]string{"jira.start_date": "2026-11-18", "jira.due_date": "2026-11-24", "jira.reporter": "Автор", "jira.component/0": "Frontend", "jira.label/0": "type:epic"} {
		if fields[key] == nil || *fields[key] != want {
			t.Errorf("%s missing or unexpected", key)
		}
	}
}
