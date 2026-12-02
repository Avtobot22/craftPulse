package handler

import (
	"fmt"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _taskAgingSnapshot = "task-aging-snapshot"

func taskAgingBinding(subject entity.Subject, q entity.TaskViewQuery) string {
	return fmt.Sprintf("%s:%s:%s:%s:%s", subject.OrganizationID, subject.UserID, subject.APIKeyID, queueID(q.Project), queueID(q.Team))
}

func readTaskAgingRequest(subject entity.Subject, p openapi.ListTasksParams, q *entity.TaskViewQuery, filter string) (string, error) {
	q.WorkAging = p.WorkAging != nil && *p.WorkAging
	if p.AgingStage != nil {
		if !p.AgingStage.Valid() {
			return "", errMalformedPage
		}
		q.AgingStage = string(*p.AgingStage)
	}
	if p.AgeBand != nil {
		if !p.AgeBand.Valid() || q.AgingStage == entity.AgingUnknown {
			return "", errMalformedPage
		}
		q.AgeBand = string(*p.AgeBand)
	}
	if p.AgingSnapshot == nil && q.AgingStage == "" && q.AgeBand == "" {
		return filter, nil
	}
	var snapshot string
	if p.AgingSnapshot != nil {
		snapshot = *p.AgingSnapshot
		if (q.AgingStage == "" && q.AgeBand == "") || len(snapshot) > 2048 {
			return "", errMalformedPage
		}
		cut, ok := decodeCursor(snapshot)
		if !ok || cut.Kind != _taskAgingSnapshot || cut.Name != taskAgingBinding(subject, *q) || cut.At.IsZero() || cut.Seq == nil || *cut.Seq < 0 {
			return "", errMalformedPage
		}
		q.AgingSnapshot = &entity.TaskAgingSnapshot{AsOf: cut.At.UTC(), Knowledge: *cut.Seq}
	}
	return fmt.Sprintf("task-aging:%q:%s:%s:%s", filter, q.AgingStage, q.AgeBand, snapshot), nil
}

func taskAgingBody(aging *entity.TaskWorkAging, binding string) openapi.TaskWorkAging {
	out := openapi.TaskWorkAging{
		AsOf: aging.AsOf, InProgress: aging.InProgress, IncompleteCollection: aging.IncompleteCollection,
		Snapshot: encodeCursor(cursorData{Kind: _taskAgingSnapshot, Name: binding, At: aging.AsOf, Seq: &aging.Knowledge}),
		Cells:    make([]openapi.TaskAgeCell, len(aging.Cells)), UnmappedStatuses: make([]openapi.TaskAgingStatusCount, len(aging.UnmappedStatuses)),
	}
	for i, cell := range aging.Cells {
		out.Cells[i] = openapi.TaskAgeCell{Stage: openapi.AgingStage(cell.Stage), Band: openapi.TaskAgeBand(cell.Band), Count: cell.Count}
	}
	for i, status := range aging.UnmappedStatuses {
		out.UnmappedStatuses[i] = openapi.TaskAgingStatusCount{Name: status.Name, Count: status.Count}
	}
	return out
}
