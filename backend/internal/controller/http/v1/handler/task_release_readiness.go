package handler

import (
	"context"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (h *tasks) GetTaskReleaseReadiness(ctx context.Context, req openapi.GetTaskReleaseReadinessRequestObject) (openapi.GetTaskReleaseReadinessResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	p := req.Params
	var focus *entity.DemoVersion
	if p.ServiceId != nil || p.Environment != nil || p.Revision != nil {
		if p.ServiceId == nil || p.Environment == nil || p.Revision == nil {
			return nil, errMalformedPage
		}
		focus = &entity.DemoVersion{ServiceID: entity.ID(*p.ServiceId), Environment: *p.Environment, Revision: *p.Revision}
	}
	result, err := h.uc.TaskReleaseReadiness(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.TaskId), focus)
	if err != nil {
		return nil, err
	}
	out := openapi.TaskReleaseReadiness{
		CanSubmitFeedback: result.CanSubmitFeedback,
		FeedbackHasMore:   result.FeedbackHasMore,
		DemoVersions:      make([]openapi.TaskReadinessDeployment, 0, len(result.DemoVersions)),
		Tests:             make([]openapi.RequirementRun, 0, len(result.Tests)),
		Feedback:          make([]openapi.TaskDemoFeedback, 0, len(result.Feedback)),
	}
	if result.Demo != nil {
		out.Demo = new(readinessDeployment(result.Demo))
	}
	if result.Production != nil {
		out.Production = new(readinessDeployment(result.Production))
	}
	for i := range result.DemoVersions {
		out.DemoVersions = append(out.DemoVersions, readinessDeployment(&result.DemoVersions[i]))
	}
	for _, run := range result.Tests {
		out.Tests = append(out.Tests, openapi.RequirementRun{Id: uuid.UUID(run.ID), Sha: run.SHA, Ref: run.Ref, StartedAt: run.StartedAt})
	}
	for i := range result.Feedback {
		out.Feedback = append(out.Feedback, taskDemoFeedbackBody(&result.Feedback[i]))
	}
	return openapi.GetTaskReleaseReadiness200JSONResponse(out), nil
}

func (h *tasks) CreateTaskDemoFeedback(ctx context.Context, req openapi.CreateTaskDemoFeedbackRequestObject) (openapi.CreateTaskDemoFeedbackResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/body", Code: entity.FieldRequired}}}
	}
	p := req.Body
	feedback, err := h.uc.CreateTaskDemoFeedback(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.TaskId), entity.ID(req.Params.IdempotencyKey), entity.TaskDemoFeedback{
		DemoVersion: entity.DemoVersion{ServiceID: entity.ID(p.ServiceId), Environment: p.Environment, Revision: p.Revision},
		Body:        p.Body,
	})
	if err != nil {
		return nil, err
	}
	return openapi.CreateTaskDemoFeedback201JSONResponse(taskDemoFeedbackBody(&feedback)), nil
}

func readinessDeployment(row *entity.TaskReadinessDeployment) openapi.TaskReadinessDeployment {
	return openapi.TaskReadinessDeployment{
		ServiceId: uuid.UUID(row.ServiceID), Environment: row.Environment, Revision: row.Revision,
		MergeRequestId: uuid.UUID(row.MRID), SourceUrl: row.SourceURL, OccurredAt: row.OccurredAt,
	}
}

func taskDemoFeedbackBody(row *entity.TaskDemoFeedback) openapi.TaskDemoFeedback {
	return openapi.TaskDemoFeedback{
		Id: uuid.UUID(row.ID), AuthorId: uuid.UUID(row.AuthorID), AuthorName: row.AuthorName, CreatedAt: row.CreatedAt,
		ServiceId: uuid.UUID(row.ServiceID), Environment: row.Environment, Revision: row.Revision, Body: row.Body,
	}
}
