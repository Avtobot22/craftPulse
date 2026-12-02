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
