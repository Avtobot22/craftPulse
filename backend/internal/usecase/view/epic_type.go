package view

import (
	"encoding/json"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Jira's explicit level takes precedence over localized or renamed issue types.
// Older snapshots and imports may only carry the source type name or native key.
func (r *taskRead) isEpic(task *entity.TaskVersion) bool {
	var raw map[string]*string
	if len(task.RawFields) > 0 && json.Unmarshal(task.RawFields, &raw) == nil {
		if level := raw["issuetype.hierarchyLevel"]; level != nil {
			return *level == "1"
		}
	}
	name := r.dictionary[task.AreaID][entity.DictionaryType][task.TypeNativeID]
	if name == "" {
		name = task.TypeNativeID
	}
	name = strings.TrimSpace(name)
	return strings.EqualFold(name, "Epic") || strings.EqualFold(name, "Эпик")
}
