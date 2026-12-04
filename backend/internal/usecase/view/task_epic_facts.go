package view

import (
	"context"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *taskRead) projectEpicFacts(ctx context.Context, scope entity.Scope, root entity.LinkEnd, flowIDs []entity.ID, ends map[entity.ID]entity.LinkEnd,
	rows *entity.AreaFacts, from time.Time, out *entity.TaskEpic,
) error {
	areas := []entity.ID{root.AreaID}
	parents := make(map[entity.ID]bool)
	for i := range rows.Tasks {
		task := &rows.Tasks[i]
		areas = addHistoryArea(areas, task.AreaID)
		if task.ParentTaskID != nil && *task.ParentTaskID == root.ID {
			parents[task.TaskID] = true
		}
	}
	nested, err := r.uc.taskRead(ctx, r.org, r.cut, r.structure, areas)
	if err != nil {
		return err
	}
	nested.settings, nested.instances = r.settings, r.instances
	byTask := make(map[entity.ID][]entity.TaskEvent)
	for i := range rows.Events {
		event := &rows.Events[i]
		byTask[event.TaskID] = append(byTask[event.TaskID], *event)
	}
	verified := verifiedEpicHistory(nested.collection)
	rootHistory := verified[root.AreaID]
	var archive *entity.Period
	if out.Kind == "epic" && (rootHistory == nil || rootHistory.After(from)) {
		archive, err = r.uc.d.Tasks.Facts.TaskImportHistory(ctx, scope, r.org, root.AreaID, r.cut.seq, r.cut.asOf)
		if err != nil {
			return err
		}
	}
	evidence := archive
	if evidence == nil && rootHistory != nil {
		evidence = &entity.Period{From: rootHistory, To: &r.cut.asOf}
	}
	flow := entity.EpicFlowInput{
		From: from, To: r.cut.asOf, Complete: !out.AccessLimited && evidence != nil, EvidencePeriod: evidence,
	}
	for i := range rows.Tasks {
		task := &rows.Tasks[i]
		end := ends[task.TaskID]
		events := byTask[task.TaskID]
		summary, fact, err := nested.summary(ctx, task, end.InstanceID, events)
		if err != nil {
			return err
		}
		ref := entity.ObjectRef{ID: task.TaskID, Kind: entity.ObjectTask, DisplayKey: taskKey(task.TaskKey), Title: taskKey(task.Title), SourceURL: summary.SourceURL}
		if relation := epicRelation(task, root.ID, parents); relation != "" {
			member := entity.TaskEpicMember{
				Task: ref, StatusID: task.StatusNativeID, StatusName: summary.StatusName, StatusMeaning: summary.Meaning, Relation: relation,
			}
			if relation == "subtask" {
				member.ParentTaskID = task.ParentTaskID
			}
			out.Members = append(out.Members, member)
		}
		if out.Kind == "epic" && slices.Contains(flowIDs, task.TaskID) {
			history := verified[task.AreaID]
			var taskArchive *entity.Period
			if archive != nil && task.AreaID == root.AreaID {
				taskArchive = archive
				history = archive.From
			}
			if task.AreaID != root.AreaID {
				flow.Complete = false
			}
			flow.Tasks = append(flow.Tasks, nested.epicFlowTask(root, task, ref, fact.Mapping, events, history, taskArchive))
		}
	}
	sortEpicMembers(out.Members)
	if out.Kind == "epic" {
		out.Flow = new(summarizeEpicFlow(flow))
	}
	return nil
}

func epicRelation(task *entity.TaskVersion, root entity.ID, direct map[entity.ID]bool) string {
	if task.ParentTaskID == nil {
		return ""
	}
	if *task.ParentTaskID == root {
		return "child"
	}
	if *task.ParentTaskID != task.TaskID && direct[*task.ParentTaskID] {
		return "subtask"
	}
	return ""
}

func verifiedEpicHistory(rows []entity.AreaCollection) map[entity.ID]*time.Time {
	out := make(map[entity.ID]*time.Time)
	for i := range rows {
		row := &rows[i]
		if row.Completeness == "complete" && row.HistoryFrom != nil && (out[row.AreaID] == nil || row.HistoryFrom.Before(*out[row.AreaID])) {
			out[row.AreaID] = row.HistoryFrom
		}
	}
	return out
}

func (r *taskRead) epicFlowTask(root entity.LinkEnd, version *entity.TaskVersion, ref entity.ObjectRef, mapping *entity.MappingVersion,
	events []entity.TaskEvent, history *time.Time, archive *entity.Period,
) entity.EpicFlowTaskFacts {
	workflow := epicWorkflowFor(mapping, root.InstanceID, r.statusCategories[version.AreaID])
	out := entity.EpicFlowTaskFacts{
		Task: ref, CreatedAt: version.CreatedSrcAt, HistoryFrom: history, EvidencePeriod: archive,
		CurrentMembership: entity.EpicMembershipOutside, CurrentCompletion: workflow.completion(&version.StatusNativeID, &version.ResolutionNative),
	}
	if version.ParentTaskID != nil && *version.ParentTaskID == root.ID {
		out.CurrentMembership = entity.EpicMembershipInside
	}
	if archive != nil && archive.To != nil && archive.To.Before(r.cut.asOf) &&
		(version.SourceUpdatedAt == nil || version.SourceUpdatedAt.Before(*archive.To)) {
		out.CurrentMembership, out.CurrentCompletion = entity.EpicMembershipUnknown, entity.EpicCompletionUnknown
	}
	for i := range events {
		event := &events[i]
		if event.Kind == entity.TaskCreated {
			if out.CreatedEventID.IsZero() && event.EventTime.Equal(version.CreatedSrcAt) {
				out.CreatedEventID = event.ID
			}
			continue
		}
		if entity.IsTaskParentField(event.FieldNativeID) {
			out.Changes = append(out.Changes, entity.EpicFlowChange{
				At: event.EventTime, EventID: event.ID, EventKey: event.EventKey,
				Parent: &entity.EpicFlowParentChange{Before: epicMembership(event.BeforeValue, root), After: epicMembership(event.AfterValue, root)},
			})
		}
	}
	if archive != nil && archive.To != nil && archive.To.Before(r.cut.asOf) {
		after := slices.IndexFunc(events, func(event entity.TaskEvent) bool { return !event.EventTime.Before(*archive.To) })
		if after < 0 {
			after = len(events)
		}
		archiveSnapshot := version.SourceUpdatedAt != nil && version.SourceUpdatedAt.Before(*archive.To) &&
			(after == 0 || !version.SourceUpdatedAt.Before(events[after-1].EventTime))
		out.Changes = append(out.Changes, workflow.changes(version, events[:after], archiveSnapshot)...)
		out.Changes = append(out.Changes, workflow.changes(version, events[after:], false)...)
	} else {
		out.Changes = append(out.Changes, workflow.changes(version, events, history != nil)...)
	}
	return out
}

func epicMembership(value *string, root entity.LinkEnd) entity.EpicFlowMembership {
	if value == nil || *value == "" {
		return entity.EpicMembershipOutside
	}
	if *value == root.NativeID {
		return entity.EpicMembershipInside
	}
	// Legacy events may carry a Jira display key instead of a stable identity.
	if root.DisplayKey != nil && *value == *root.DisplayKey {
		return entity.EpicMembershipUnknown
	}
	return entity.EpicMembershipOutside
}
