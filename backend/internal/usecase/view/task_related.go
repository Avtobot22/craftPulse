package view

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type sourceTaskRelation struct {
	NativeID string `json:"task_native_id"`
	Label    string `json:"label"`
}

type relatedTaskTarget struct {
	id          entity.ID
	kind, label string
}

func (r *taskRead) relatedTasks(ctx context.Context, s entity.Subject, scope entity.Scope, task entity.LinkEnd, out *entity.TaskDetail) error {
	v := &out.Version
	relations, err := sourceTaskRelations(v)
	if err != nil {
		return err
	}
	var targets []relatedTaskTarget
	if v.ParentTaskID != nil && *v.ParentTaskID != task.ID {
		targets = append(targets, relatedTaskTarget{*v.ParentTaskID, "parent", "Родительская задача"})
	}
	if len(relations) != 0 {
		natives := make([]string, 0, len(relations))
		for _, relation := range relations {
			natives = append(natives, relation.NativeID)
		}
		ids, err := r.uc.d.Tasks.Facts.TaskIDsBySource(ctx, r.org, task.InstanceID, task.NativeNS, natives, r.cut.seq)
		if err != nil {
			return err
		}
		for _, relation := range relations {
			if id, found := ids[relation.NativeID]; found && id != task.ID {
				targets = append(targets, relatedTaskTarget{id, "issue_link", relation.Label})
			}
		}
	}
	if len(targets) == 0 {
		return nil
	}
	ids := make([]entity.ID, 0, len(targets))
	for _, target := range targets {
		ids = append(ids, target.id)
	}
	_, visible, err := r.uc.codeScope(ctx, s, scope, _getTask, ids)
	if err != nil {
		return err
	}
	for _, target := range targets {
		end := visible[target.id]
		if end.Kind != entity.ObjectTask || end.InstanceID != task.InstanceID || end.NativeNS != task.NativeNS {
			if !slices.Contains(out.Redactions, "links") {
				out.Redactions = append(out.Redactions, "links")
			}
			continue
		}
		source, err := r.instance(ctx, end.InstanceID)
		if err != nil {
			return err
		}
		ref := entity.ObjectRef{ID: end.ID, Kind: entity.ObjectTask, DisplayKey: end.DisplayKey, Title: end.Title}
		if end.DisplayKey != nil {
			ref.SourceURL = trackerTaskURL(source, *end.DisplayKey)
		}
		out.RelatedTasks = append(out.RelatedTasks, entity.TaskRelated{Kind: target.kind, Label: target.label, To: ref})
	}
	return nil
}

func sourceTaskRelations(v *entity.TaskVersion) ([]sourceTaskRelation, error) {
	var rows []sourceTaskRelation
	if len(v.RelatedTasks) > 0 {
		if err := json.Unmarshal(v.RelatedTasks, &rows); err != nil {
			return nil, fmt.Errorf("decode related task facts: %w", err)
		}
	} else if len(v.RawFields) > 0 {
		// Jira snapshots collected before the structured relation have the native
		// target but no display label. Preserve the link until the next collection.
		var fields map[string]*string
		if err := json.Unmarshal(v.RawFields, &fields); err != nil {
			return nil, fmt.Errorf("decode task source fields: %w", err)
		}
		for key, value := range fields {
			if !strings.HasPrefix(key, "issuelink/") || value == nil {
				continue
			}
			parts := strings.SplitN(*value, "/", 3)
			if len(parts) == 3 && (parts[0] == "outward" || parts[0] == "inward") && parts[2] != "" {
				rows = append(rows, sourceTaskRelation{parts[2], "Связана с задачей"})
			}
		}
	}
	for i := range rows {
		rows[i].Label = strings.TrimSpace(rows[i].Label)
	}
	rows = slices.DeleteFunc(rows, func(row sourceTaskRelation) bool { return row.NativeID == "" || row.Label == "" })
	slices.SortFunc(rows, func(a, b sourceTaskRelation) int {
		return cmp.Or(cmp.Compare(a.Label, b.Label), cmp.Compare(a.NativeID, b.NativeID))
	})
	return slices.Compact(rows), nil
}
