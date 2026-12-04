package handler

import (
	"context"
	"slices"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _sprintPageLimit = 100

func (h *tasks) ListSprints(ctx context.Context, req openapi.ListSprintsRequestObject) (openapi.ListSprintsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	p := req.Params
	if (p.From == nil) != (p.To == nil) || p.From != nil && !p.From.Before(*p.To) {
		return nil, errMalformedPage
	}
	if p.Alignment != nil && (p.From == nil || !p.Alignment.Valid()) {
		return nil, errMalformedPage
	}
	limit := _sprintPageLimit
	if p.Limit != nil {
		limit, err = pageLimit(p.Limit)
		if err != nil {
			return nil, err
		}
	}
	q := entity.SprintQuery{Project: new(entity.ID(req.ProjectId)), ID: (*entity.ID)(p.SprintId), Team: (*entity.ID)(p.TeamId), From: p.From, To: p.To, AlignPlannedMidpoint: p.Alignment != nil}
	page, err := h.uc.ListSprints(ctx, s, scope, q)
	if err != nil {
		return nil, err
	}
	binding := s.OrganizationID.String() + ":" + s.UserID.String() + ":" + q.Project.String() + ":" + queueID(q.ID) + ":" + queueID(q.Team)
	if p.From != nil {
		binding += ":" + p.From.UTC().Format(time.RFC3339Nano) + ":" + p.To.UTC().Format(time.RFC3339Nano)
	}
	if q.AlignPlannedMidpoint {
		binding += ":planned_midpoint"
	}
	items := page.Items
	if p.Cursor != nil {
		cursor, ok := decodeCursor(*p.Cursor)
		if !ok || cursor.Kind != "sprints" || cursor.Name != binding {
			return nil, errMalformedPage
		}
		at := slices.IndexFunc(items, func(s entity.SprintDetail) bool { return s.ID == entity.ID(cursor.ID) })
		if at == -1 {
			return nil, errMalformedPage
		}
		items = items[at+1:]
	}
	var next *string
	if len(items) > limit {
		items = items[:limit]
		next = new(encodeCursor(cursorData{Kind: "sprints", Name: binding, ID: uuid.UUID(items[len(items)-1].ID)}))
	}
	out := openapi.SprintPage{Data: make([]openapi.SprintDetail, len(items)), NextCursor: next, AccessLimited: page.AccessLimited, Project: sprintMetricsBody(&page.Project)}
	for i := range items {
		out.Data[i] = sprintDetailBody(&items[i])
	}
	return openapi.ListSprints200JSONResponse(out), nil
}

func (h *tasks) GetSprint(ctx context.Context, req openapi.GetSprintRequestObject) (openapi.GetSprintResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	page, err := h.uc.ListSprints(ctx, s, scope, entity.SprintQuery{ID: new(entity.ID(req.SprintId))})
	if err != nil {
		return nil, err
	}
	if len(page.Items) == 0 {
		return nil, entity.ErrNotFound
	}
	return openapi.GetSprint200JSONResponse(sprintDetailBody(&page.Items[0])), nil
}

func sprintDetailBody(row *entity.SprintDetail) openapi.SprintDetail {
	out := openapi.SprintDetail{
		Id: uuid.UUID(row.ID), BoardId: row.BoardID, NativeId: row.NativeID, Name: row.Name, Goal: nonemptySprintValue(row.Goal),
		SourceInstanceId: new(uuid.UUID(row.InstanceID)), SourceProvider: nonemptySprintValue(row.Provider), SnapshotAt: row.SnapshotAt,
		State: openapi.SprintDetailState(row.State), TeamId: uuidPtr(row.TeamID), TeamName: nonemptySprintValue(row.TeamName),
		Timezone: nonemptySprintValue(row.TimeZone), StartAt: row.Start, PlannedEndAt: row.PlannedEnd, ClosedAt: row.Closed,
		ResultAt: row.ResultAt, ResultKind: new(openapi.SprintDetailResultKind(row.ResultKind)), ReceiptId: uuid.UUID(row.ReceiptID),
		Provenance: openapi.SprintDetailProvenance(row.Provenance), Coverage: openapi.SprintDetailCoverage(row.Metrics.Coverage),
		CoverageReason: nonemptySprintValue(row.Metrics.CoverageReason), Metrics: sprintMetricsBody(&row.Metrics),
		Tasks: make([]openapi.SprintTask, len(row.Tasks)), Events: make([]openapi.SprintEvent, len(row.Events)),
		Points: make([]openapi.SprintPoint, len(row.Points)),
	}
	if row.DueMetrics != nil {
		out.DueMetrics = new(sprintMetricsBody(row.DueMetrics))
	}
	for i, t := range row.Tasks {
		task := openapi.SprintTask{
			TaskId: uuid.UUID(t.ID), Key: t.Key, Title: t.Title, Relation: openapi.SprintTaskRelation(t.Relation),
			Planned: t.Planned, Added: t.Added, Removed: t.Removed, InScope: t.InScope, Outcome: openapi.SprintTaskOutcome(t.Outcome),
			EstimateAtStart: t.EstimateAtStart,
		}
		if t.Epic != nil {
			task.Epic = &openapi.SprintTaskRef{TaskId: uuid.UUID(t.Epic.ID), Key: t.Epic.Key, Title: t.Epic.Title}
		}
		out.Tasks[i] = task
	}
	for i := range row.Events {
		e := &row.Events[i]
		event := openapi.SprintEvent{
			TaskId: uuid.UUID(e.TaskID), Id: e.NativeID, At: e.At, Sequence: e.Order,
			Kind: openapi.SprintEventKind(e.Kind), Estimate: e.Estimate, ReceiptId: uuid.UUID(e.ReceiptID),
		}
		if e.Status != "" {
			event.Status = new(openapi.SprintEventStatus(e.Status))
		}
		out.Events[i] = event
	}
	for i, p := range row.Points {
		out.Points[i] = openapi.SprintPoint{At: p.At, Scope: p.Scope, Done: p.Done, PlannedDone: p.PlannedDone}
	}
	return out
}

func sprintMetricsBody(m *entity.SprintMetrics) openapi.SprintMetrics {
	return openapi.SprintMetrics{
		Planned: m.Planned, Completed: m.Completed, Remaining: m.Remaining,
		AddedTasks: m.AddedTasks, RemovedTasks: m.RemovedTasks, ChangedTasks: m.ChangedTasks, AddOperations: m.AddOperations, RemoveOperations: m.RemoveOperations,
		AddedCompleted: m.AddedCompleted, CompletionRatio: m.CompletionRatio, RemainingRatio: m.RemainingRatio,
		PlannedEstimate: m.PlannedEstimate, EstimatedTasks: m.EstimatedTasks, EstimateUnit: nonemptySprintValue(m.EstimateUnit),
		Coverage: openapi.SprintMetricsCoverage(m.Coverage), CoverageReason: nonemptySprintValue(m.CoverageReason),
	}
}

func nonemptySprintValue(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}
