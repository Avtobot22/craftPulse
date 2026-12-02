package jiracloud

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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
	require.Equal(t, new("Как воспроизвести\nПлатёж принят\nОткрыть <b>заявку</b>\n• Повторить callback"), issueDescription(adf))
	assert.Nil(t, issueDescription(json.RawMessage(`null`)))
	assert.Nil(t, issueDescription(json.RawMessage(`{"type":"paragraph","text":"malformed root"}`)))
	assert.Nil(t, issueDescription(json.RawMessage(`{"type":"doc","version":1,"content":[]}`)))
	long, err := json.Marshal(strings.Repeat("я", _descriptionLimit+1))
	require.NoError(t, err)
	assert.Equal(t, new(strings.Repeat("я", _descriptionLimit)), issueDescription(long))
}
