package view

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestEpicUsesAuthoritativeLevelBeforeTypeName(t *testing.T) {
	t.Parallel()
	reader := taskRead{}
	for _, tc := range []struct {
		name, kind, raw string
		want            bool
	}{
		{"custom hierarchy type", "Initiative for payments", `{"issuetype.hierarchyLevel":"1"}`, true},
		{"renamed story", "Epic", `{"issuetype.hierarchyLevel":"0"}`, false},
		{"initiative above epic", "Epic", `{"issuetype.hierarchyLevel":"2"}`, false},
		{"legacy imported type", "Эпик", "{}", true},
		{"unknown type", "11301", "{}", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tc.want, reader.isEpic(&entity.TaskVersion{TypeNativeID: tc.kind, RawFields: []byte(tc.raw)}))
		})
	}
}
