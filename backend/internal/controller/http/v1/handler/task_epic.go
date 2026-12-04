package handler

import (
	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func taskEpicBody(epic *entity.TaskEpic) *openapi.TaskEpic {
	if epic == nil {
		return nil
	}
	out := &openapi.TaskEpic{
		Kind: openapi.TaskEpicKind(epic.Kind), AsOf: epic.AsOf, AccessLimited: epic.AccessLimited,
		Members: make([]openapi.TaskEpicMember, len(epic.Members)), Flow: taskEpicFlowBody(epic.Flow),
	}
	for i := range epic.Members {
		member := &epic.Members[i]
		item := &out.Members[i]
		item.Task, item.Relation, item.ParentTaskId = taskObjectRef(member.Task), openapi.TaskEpicMemberRelation(member.Relation), uuidPtr(member.ParentTaskID)
		item.Status = openapi.TaskStatus{NativeId: member.StatusID, Name: member.StatusName, Meaning: openapi.TaskStatusMeaning(member.StatusMeaning)}
		if len(member.MergeRequests) > 0 {
			links := make([]openapi.TaskEpicMergeRequest, len(member.MergeRequests))
			for j := range member.MergeRequests {
				mr := &member.MergeRequests[j]
				links[j] = openapi.TaskEpicMergeRequest{Object: taskObjectRef(mr.Object), HeadSha: mr.HeadSHA}
			}
			item.MergeRequests = &links
		}
	}
	return out
}

func taskEpicFlowBody(flow *entity.EpicFlow) *openapi.TaskEpicFlow {
	if flow == nil {
		return nil
	}
	return &openapi.TaskEpicFlow{
		From: flow.From, To: flow.To, Partial: flow.Partial,
		Periods: taskEpicPeriodsBody(flow.Periods), Weeks: taskEpicPeriodsBody(flow.Weeks),
	}
}

func taskEpicPeriodsBody(periods []entity.EpicFlowPeriod) []openapi.TaskEpicFlowPeriod {
	out := make([]openapi.TaskEpicFlowPeriod, len(periods))
	for i := range periods {
		period := &periods[i]
		item := &out[i]
		*item = openapi.TaskEpicFlowPeriod{
			From: period.From, To: period.To, Created: period.Created, Added: period.Added, Removed: period.Removed, Closed: period.Closed, Reopened: period.Reopened,
			Scope: period.Scope, Done: period.Done, Progress: period.Progress, Partial: period.Partial,
			Events: make([]openapi.TaskEpicFlowEvent, len(period.Events)),
		}
		rate := &period.ReopenRate
		item.ReopenRate = openapi.TaskEpicReopenRate{
			FollowUpDays: rate.FollowUpDays, Numerator: rate.Numerator, Denominator: rate.Denominator,
			Immature: rate.Immature, Incomplete: rate.Incomplete, Value: rate.Value, Partial: rate.Partial,
		}
		for j := range period.Events {
			event := &period.Events[j]
			e := &item.Events[j]
			*e = openapi.TaskEpicFlowEvent{Task: taskObjectRef(event.Task), At: event.At, Kind: openapi.TaskEpicFlowEventKind(event.Kind)}
			if !event.EventID.IsZero() {
				e.EventId = new(uuid.UUID(event.EventID))
			}
		}
		if period.SnapshotMembers != nil {
			snapshot := make([]openapi.TaskEpicSnapshotMember, len(*period.SnapshotMembers))
			for j := range *period.SnapshotMembers {
				member := &(*period.SnapshotMembers)[j]
				snapshot[j] = openapi.TaskEpicSnapshotMember{Task: taskObjectRef(member.Task), Done: member.Done}
				if member.TerminalWithoutDelivery {
					snapshot[j].TerminalWithoutDelivery = new(openapi.True)
				}
			}
			item.SnapshotMembers = &snapshot
		}
	}
	return out
}
