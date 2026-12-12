package handler

import (
	"context"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
)

type tasks struct{ uc usecase.TaskViews }

func (h *tasks) ListTasks(ctx context.Context, req openapi.ListTasksRequestObject) (openapi.ListTasksResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	q, filter, err := taskQuery(s, req.Params)
	if err != nil {
		return nil, err
	}
	page, err := h.uc.ListTasks(ctx, s, scope, q)
	if err != nil {
		return nil, err
	}
	out := openapi.TaskPage{Data: make([]openapi.TaskSummary, len(page.Items)), AccessLimited: len(page.Notes) > 0, AccessNotes: accessNotes(page.Notes)}
	if paths := page.DeliveryPaths; paths != nil {
		delivery := taskDeliveryBody(paths)
		out.DeliveryPaths = &delivery
	}
	if aging := page.WorkAging; aging != nil {
		summary := taskAgingBody(aging, taskAgingBinding(s, q))
		out.WorkAging = &summary
	}
	if mix := page.WorkMix; mix != nil {
		summary := openapi.WorkMix{AsOf: mix.AsOf, Total: mix.Total, InProgress: mix.InProgress, AssessedTargets: mix.AssessedTargets, OverTarget: mix.OverTarget}
		summary.Types = make([]struct {
			Count    int     `json:"count"`
			TaskType *string `json:"task_type"`
		}, len(mix.Types))
		for i, t := range mix.Types {
			summary.Types[i].Count = t.Count
			summary.Types[i].TaskType = t.Type
		}
		out.WorkMix = &summary
	}
	if page.EmptyReason != "" {
		reason := openapi.TaskPageEmptyReason(page.EmptyReason)
		out.EmptyReason = &reason
	}
	for i := range page.Items {
		out.Data[i] = taskSummaryBody(&page.Items[i])
	}
	if n := page.Next; n != nil {
		c := cursorData{Kind: "tasks", Name: filter, At: n.AsOf, Seq: &n.Knowledge, ID: uuid.UUID(n.ID)}
		switch strings.TrimPrefix(q.Sort, "-") {
		case "age":
			c.TaskAge = n.Age
		case "updated_at":
			if n.UpdatedAt != nil {
				c.OpenedAt = *n.UpdatedAt
			}
		case "key":
			c.TaskKey = n.Key
		}
		raw := encodeCursor(c)
		out.NextCursor = &raw
	}
	return openapi.ListTasks200JSONResponse(out), nil
}

func taskQuery(s entity.Subject, p openapi.ListTasksParams) (entity.TaskViewQuery, string, error) {
	limit, err := pageLimit(p.Limit)
	if err != nil {
		return entity.TaskViewQuery{}, "", err
	}
	q := entity.TaskViewQuery{Limit: limit, Project: (*entity.ID)(p.ProjectId), Team: (*entity.ID)(p.TeamId), OverTarget: p.OverTarget, Sort: "-age"}
	q.EpicsOnly = p.EpicsOnly != nil && *p.EpicsOnly
	q.Type = p.TaskType
	q.Untyped = p.Untyped != nil && *p.Untyped
	q.WorkMix = p.WorkMix != nil && *p.WorkMix
	q.DeliveryPaths = p.DeliveryPaths != nil && *p.DeliveryPaths
	if q.DeliveryPaths && q.Project == nil {
		return q, "", errMalformedPage
	}
	if q.Type != nil && (q.Untyped || strings.TrimSpace(*q.Type) == "" || utf8.RuneCountInString(*q.Type) > 255) {
		return q, "", errMalformedPage
	}
	if p.StatusMeaning != nil {
		if !p.StatusMeaning.Valid() {
			return q, "", errMalformedPage
		}
		q.Meaning = string(*p.StatusMeaning)
	}
	if p.Sort != nil {
		if !p.Sort.Valid() {
			return q, "", errMalformedPage
		}
		q.Sort = string(*p.Sort)
	}
	over := ""
	if p.OverTarget != nil {
		over = strconv.FormatBool(*p.OverTarget)
	}
	filter := strings.Join([]string{s.OrganizationID.String(), s.UserID.String(), s.APIKeyID.String(), queueID(q.Project), queueID(q.Team), q.Meaning, over, q.Sort}, ":")
	if q.EpicsOnly {
		filter += ":epics"
	}
	if q.Untyped {
		filter += ":untyped"
	}
	if q.Type != nil {
		filter += ":type=" + *q.Type
	}
	filter, err = readTaskAgingRequest(s, p, &q, filter)
	if err != nil {
		return q, "", err
	}
	if p.Cursor == nil {
		return q, filter, nil
	}
	c, ok := decodeCursor(*p.Cursor)
	if !ok || c.Kind != "tasks" || c.Name != filter || c.At.IsZero() || c.ID == uuid.Nil || c.Seq == nil || *c.Seq < 0 ||
		c.TaskAge != nil && *c.TaskAge < 0 {
		return q, "", errMalformedPage
	}
	if snap := q.AgingSnapshot; snap != nil && (!snap.AsOf.Equal(c.At) || snap.Knowledge != *c.Seq) {
		return q, "", errMalformedPage
	}
	q.After = &entity.TaskViewCursor{AsOf: c.At, Knowledge: *c.Seq, ID: entity.ID(c.ID), Age: c.TaskAge, Key: c.TaskKey}
	if !c.OpenedAt.IsZero() {
		q.After.UpdatedAt = &c.OpenedAt
	}
	return q, filter, nil
}

func (h *tasks) GetTask(ctx context.Context, req openapi.GetTaskRequestObject) (openapi.GetTaskResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	detail, err := h.uc.GetTask(ctx, s, scope, entity.ID(req.TaskId))
	if err != nil {
		return nil, err
	}
	return openapi.GetTask200JSONResponse(taskDetailBody(&detail)), nil
}

func (h *tasks) ListTaskEvents(ctx context.Context, req openapi.ListTaskEventsRequestObject) (openapi.ListTaskEventsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	limit, err := pageLimit(req.Params.Limit)
	if err != nil {
		return nil, err
	}
	binding := strings.Join([]string{s.OrganizationID.String(), s.UserID.String(), s.APIKeyID.String(), req.TaskId.String()}, ":")
	after, err := timelineCursor(req.Params.Cursor, "task-events", binding)
	if err != nil {
		return nil, err
	}
	q := entity.TaskEventQuery{Limit: limit, After: after}
	page, err := h.uc.ListTaskEvents(ctx, s, scope, entity.ID(req.TaskId), q)
	if err != nil {
		return nil, err
	}
	return openapi.ListTaskEvents200JSONResponse(timelineBody(&page, "task-events", binding)), nil
}

func (h *tasks) ListProjectTimeline(ctx context.Context, req openapi.ListProjectTimelineRequestObject) (openapi.ListProjectTimelineResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	p := req.Params
	limit, err := pageLimit(p.Limit)
	if err != nil {
		return nil, err
	}
	q := entity.ProjectTimelineQuery{
		Daily:          p.Daily != nil && *p.Daily,
		Activity:       p.Activity != nil && *p.Activity,
		TaskEventQuery: entity.TaskEventQuery{Limit: limit},
		From:           p.From, To: p.To, RevisionID: (*entity.ID)(p.RevisionId),
	}
	if p.ActorKind != nil {
		if !p.ActorKind.Valid() {
			return nil, errMalformedPage
		}
		q.ActorKind = entity.PersonKind(*p.ActorKind)
	}
	if p.ObjectKind != nil {
		switch *p.ObjectKind {
		case "task", "merge_request", "document":
			q.ObjectKind = entity.ObjectKind(*p.ObjectKind)
		case "pipeline":
			q.ObjectKind = entity.ObjectCIRun
		default:
			return nil, errMalformedPage
		}
	}
	if p.PipelineOutcome != nil {
		if !p.PipelineOutcome.Valid() || q.ObjectKind != "" && q.ObjectKind != entity.ObjectCIRun {
			return nil, errMalformedPage
		}
		q.PipelineOutcome = entity.CIOutcome(*p.PipelineOutcome)
		q.ObjectKind = entity.ObjectCIRun
	}
	binding := strings.Join([]string{
		s.OrganizationID.String(), s.UserID.String(), s.APIKeyID.String(), req.ProjectId.String(),
		q.From.UTC().Format(time.RFC3339Nano), q.To.UTC().Format(time.RFC3339Nano), queueID(q.RevisionID), string(q.ActorKind), string(q.ObjectKind),
	}, ":")
	if q.Daily {
		binding += ":daily"
	}
	if q.PipelineOutcome != "" {
		binding += ":" + string(q.PipelineOutcome)
	}
	q.After, err = timelineCursor(p.Cursor, "project-timeline", binding)
	if err != nil {
		return nil, err
	}
	page, err := h.uc.ListProjectTimeline(ctx, s, scope, entity.ID(req.ProjectId), q)
	if err != nil {
		return nil, err
	}
	return openapi.ListProjectTimeline200JSONResponse(timelineBody(&page, "project-timeline", binding)), nil
}

func timelineCursor(raw *string, kind, binding string) (*entity.TaskEventCursor, error) {
	if raw == nil {
		return nil, nil
	}
	c, ok := decodeCursor(*raw)
	if !ok || c.Kind != kind || c.Name != binding || c.At.IsZero() || c.ID == uuid.Nil ||
		c.Seq == nil || *c.Seq < 0 || c.OpenedAt.IsZero() || c.OpenedAt.After(c.At) {
		return nil, errMalformedPage
	}
	return &entity.TaskEventCursor{AsOf: c.At, Knowledge: *c.Seq, EventTime: c.OpenedAt, ID: entity.ID(c.ID)}, nil
}

func timelineBody(page *entity.TaskEventPage, kind, binding string) openapi.TimelinePage {
	out := openapi.TimelinePage{
		Data: make([]openapi.TimelineEvent, len(page.Items)), HistoryFrom: page.HistoryFrom,
		AccessLimited: len(page.Notes) > 0, AccessNotes: accessNotes(page.Notes),
	}
	if page.Activity != nil {
		weeks := make([]openapi.ActivityWeek, len(page.Activity))
		for i, week := range page.Activity {
			weeks[i] = openapi.ActivityWeek{Start: week.Start, Tasks: week.Tasks, DistinctTasks: &week.DistinctTasks, MergeRequests: week.MergeRequests, Ci: week.CI, Documents: week.Documents, FinishedRuns: &week.FinishedRuns}
		}
		out.Activity = &weeks
		if page.LatestFailedPipeline != nil {
			object := taskObjectRef(*page.LatestFailedPipeline)
			out.LatestFailedPipeline = &object
		}
		if page.LatestPipeline != nil {
			object := taskObjectRef(*page.LatestPipeline)
			out.LatestPipeline = &object
		}
	}
	for i := range page.Items {
		event := &page.Items[i]
		out.Data[i] = openapi.TimelineEvent{
			Id: uuid.UUID(event.ID), Object: taskObjectRef(event.Object), EventKind: event.Kind,
			Field: event.Field, BeforeValue: event.Before, AfterValue: event.After,
			BeforeAccountName: optional(event.BeforeAccountName), AfterAccountName: optional(event.AfterAccountName),
			Actor:     openapi.ActorRef{AccountId: uuidPtr(event.AccountID), Kind: openapi.ActorRefKind(event.ActorKind), DisplayName: optional(event.ActorName)},
			EventTime: event.EventTime, EventOffsetSeconds: event.EventOffsetS, ObservedAt: event.ObservedAt,
			ObservedVia: openapi.TimelineEventObservedVia(event.ObservedVia), Late: event.Late,
		}
	}
	if n := page.Next; n != nil {
		cursor := encodeCursor(cursorData{
			Kind: kind, Name: binding, At: n.AsOf, Seq: &n.Knowledge, OpenedAt: n.EventTime, ID: uuid.UUID(n.ID),
		})
		out.NextCursor = &cursor
	}
	type source = struct {
		Completeness openapi.TimelinePageSourcesCompleteness `json:"completeness"`
		ConnectionId uuid.UUID                               `json:"connection_id"` //nolint:revive,staticcheck // Matches the generated OpenAPI field.
		HistoryFrom  *time.Time                              `json:"history_from"`
		Provider     openapi.Provider                        `json:"provider"`
	}
	if page.Sources != nil {
		sources := make([]source, len(page.Sources))
		for i, item := range page.Sources {
			sources[i] = source{
				ConnectionId: uuid.UUID(item.ConnectionID), Provider: openapi.Provider(item.Provider),
				HistoryFrom: item.HistoryFrom, Completeness: openapi.TimelinePageSourcesCompleteness(item.Completeness),
			}
		}
		out.Sources = &sources
	}
	return out
}

func taskSummaryBody(task *entity.TaskSummary) openapi.TaskSummary {
	targetConfigured := task.Target != nil
	out := openapi.TaskSummary{
		Id: uuid.UUID(task.Version.TaskID), Key: optional(task.Version.TaskKey), Title: optional(task.Version.Title),
		ProjectId: uuidPtr(task.ProjectID), TeamId: uuidPtr(task.TeamID), TaskType: task.Type, SizeLabel: task.Size,
		AgeSeconds: task.AgeSeconds, OverTarget: task.OverTarget, TargetConfigured: &targetConfigured, UpdatedAt: task.Version.SourceUpdatedAt, SourceUrl: task.SourceURL,
		Status: openapi.TaskStatus{NativeId: task.Version.StatusNativeID, Name: task.StatusName, Meaning: openapi.TaskStatusMeaning(task.Meaning)},
	}
	if id := task.Version.AssigneeAccountID; id != nil {
		out.Assignee = &openapi.TaskAssignee{AccountId: uuid.UUID(*id), DisplayName: optional(task.AssigneeName)}
	}
	if task.Provider != "" {
		out.SourceProvider = new(openapi.Provider(task.Provider))
	}
	return out
}

func taskDetailBody(detail *entity.TaskDetail) openapi.TaskDetail {
	s := taskSummaryBody(&detail.TaskSummary)
	type block = struct {
		From time.Time  `json:"from"`
		To   *time.Time `json:"to"`
	}
	type observation = struct {
		Action   openapi.TaskDetailObservationsAction    `json:"action"`
		Basis    []openapi.ObjectRef                     `json:"basis"`
		Kind     openapi.TaskDetailObservationsKind      `json:"kind"`
		Question *openapi.TaskDetailObservationsQuestion `json:"question,omitempty"`
		Since    *time.Time                              `json:"since"`
	}
	out := openapi.TaskDetail{
		Assignee:        s.Assignee,
		ImportReceiptId: uuidPtr(detail.ImportReceiptID),
		Description:     optional(detail.Version.Description), DescriptionDocument: taskDocument(detail.Version.DescriptionDocument), TrackerFields: trackerFields(detail.Version.RawFields),
		Epic: taskEpicBody(detail.Epic),
		Id:   s.Id, Key: s.Key, Title: s.Title, ProjectId: s.ProjectId, TeamId: s.TeamId, TaskType: s.TaskType, SizeLabel: s.SizeLabel,
		Status: s.Status, AgeSeconds: s.AgeSeconds, OverTarget: s.OverTarget, UpdatedAt: s.UpdatedAt, SourceUrl: s.SourceUrl,
		BlockedIntervals: make([]block, len(detail.Blocked)), Observations: make([]observation, len(detail.Observations)),
		Links: make([]openapi.Link, len(detail.Links)), Redactions: append([]string{}, detail.Redactions...),
	}
	if d := detail.ProductionDelivery; d != nil {
		out.ProductionDelivery = &openapi.TaskProductionDelivery{State: openapi.TaskProductionDeliveryState(d.State), From: d.From, To: d.To}
		if r := d.Release; r != nil {
			incidents := make([]openapi.ReleaseIncident, 0, len(r.Incidents))
			for _, i := range r.Incidents {
				incidents = append(incidents, openapi.ReleaseIncident{Title: i.Title, SourceUrl: i.SourceURL, OccurredAt: i.OccurredAt, RecoveredAt: i.RecoveredAt})
			}
			out.ProductionDelivery.Release = &openapi.TaskProductionRelease{
				RolledBack:     r.RolledBack,
				MergeRequestId: uuid.UUID(r.MRID), Sha: r.SHA, Environment: r.Environment, OccurredAt: r.OccurredAt, SourceUrl: r.SourceURL,
			}
			if len(incidents) > 0 {
				out.ProductionDelivery.Release.ConfirmedIncidents = &incidents
			}
		}
	}
	if len(detail.RequirementRuns) > 0 {
		runs := make([]openapi.RequirementRun, 0, len(detail.RequirementRuns))
		for _, run := range detail.RequirementRuns {
			runs = append(runs, openapi.RequirementRun{Id: uuid.UUID(run.ID), Sha: run.SHA, Ref: run.Ref, StartedAt: run.StartedAt})
		}
		out.RequirementRuns = &runs
	}
	if t := detail.Target; t != nil {
		out.Target = &struct {
			DurationSeconds int `json:"duration_seconds"`
			VersionNo       int `json:"version_no"`
		}{int(t.DurationSeconds), t.VersionNo}
	}
	for i, iv := range detail.Blocked {
		out.BlockedIntervals[i] = block{From: iv.From, To: iv.To}
	}
	for i, obs := range detail.Observations {
		o := &out.Observations[i]
		o.Action, o.Kind, o.Since = openapi.TaskDetailObservationsAction(obs.Action), openapi.TaskDetailObservationsKind(obs.Kind), obs.Since
		o.Basis = make([]openapi.ObjectRef, len(obs.Basis))
		for j, basis := range obs.Basis {
			o.Basis[j] = taskObjectRef(basis)
		}
		if obs.Question != "" {
			q := openapi.TaskDetailObservationsQuestion(obs.Question)
			o.Question = &q
		}
	}
	for i := range detail.Links {
		link := &detail.Links[i]
		e := &link.Edge
		out.Links[i] = openapi.Link{
			Id: uuid.UUID(e.ID), FromObjectId: uuid.UUID(e.From), LinkType: openapi.LinkLinkType(e.Type),
			Status: openapi.LinkStatus(e.Status), Method: openapi.LinkMethod(e.Method), DecidedAt: e.DecidedAt, To: taskObjectRef(link.To),
		}
	}
	if len(detail.RelatedTasks) > 0 {
		items := make([]openapi.TaskRelated, len(detail.RelatedTasks))
		for i, rel := range detail.RelatedTasks {
			items[i] = openapi.TaskRelated{Kind: openapi.TaskRelatedKind(rel.Kind), Label: rel.Label, To: taskObjectRef(rel.To)}
		}
		out.RelatedTasks = &items
	}
	return out
}

func taskObjectRef(ref entity.ObjectRef) openapi.ObjectRef {
	return openapi.ObjectRef{Kind: _refKinds[ref.Kind], Id: uuid.UUID(ref.ID), DisplayKey: ref.DisplayKey, Title: ref.Title, SourceUrl: ref.SourceURL}
}

func taskDocument(data []byte) *[]openapi.TaskDescriptionNode {
	var nodes []openapi.TaskDescriptionNode
	if len(data) == 0 || json.Unmarshal(data, &nodes) != nil {
		return nil
	}
	return &nodes
}

func trackerFields(data []byte) *openapi.TaskTrackerFields {
	var raw map[string]*string
	if len(data) == 0 || json.Unmarshal(data, &raw) != nil {
		return nil
	}
	out := openapi.TaskTrackerFields{Reporter: raw["jira.reporter"], Priority: raw["priority.name"], StartDate: raw["jira.start_date"], DueDate: raw["jira.due_date"]}
	var components, labels []string
	for k, v := range raw {
		if v == nil || *v == "" {
			continue
		}
		switch {
		case strings.HasPrefix(k, "jira.component/"):
			components = append(components, *v)
		case strings.HasPrefix(k, "jira.label/"):
			labels = append(labels, *v)
		}
	}
	if len(components) > 0 {
		slices.Sort(components)
		out.Components = &components
	}
	if len(labels) > 0 {
		slices.Sort(labels)
		out.Labels = &labels
	}
	if out.Reporter == nil && out.Priority == nil && out.StartDate == nil && out.DueDate == nil && out.Components == nil && out.Labels == nil {
		return nil
	}
	return &out
}
