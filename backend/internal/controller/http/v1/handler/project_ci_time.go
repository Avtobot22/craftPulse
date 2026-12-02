package handler

import (
	"context"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (h *codeDetails) GetProjectCiTime(ctx context.Context, req openapi.GetProjectCiTimeRequestObject) (openapi.GetProjectCiTimeResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	q := entity.ProjectCITimeQuery{From: req.Params.From, To: req.Params.To}
	page, err := h.uc.ProjectCITime(ctx, s, scope, entity.ID(req.ProjectId), q)
	if err != nil {
		return nil, err
	}
	out := openapi.ProjectCITime{
		Data: make([]openapi.ProjectCIJobTime, len(page.Jobs)), JobCount: page.JobCount,
		Attempts: page.Attempts, MeasuredAttempts: page.Measured, IncompleteHistory: page.IncompleteHistory,
		AccessLimited: len(page.Notes) > 0, AccessNotes: accessNotes(page.Notes),
	}
	for i := range page.Jobs {
		row := &page.Jobs[i]
		item := openapi.ProjectCIJobTime{
			AreaId: uuid.UUID(row.AreaID), SourceName: row.SourceName, JobKey: row.JobKey,
			ExamplePipelineId: uuid.UUID(row.PipelineID), ExampleConfigFingerprint: row.ConfigFingerprint,
			Attempts: row.Attempts, MeasuredAttempts: row.Measured, Retries: row.Retries, MeasuredRetries: row.MeasuredRetries,
		}
		if row.Measured > 0 {
			item.TotalSeconds = new(row.TotalSeconds)
		}
		if row.MeasuredRetries > 0 || row.Retries == 0 {
			item.RetrySeconds = new(row.RetrySeconds)
		}
		out.Data[i] = item
	}
	return openapi.GetProjectCiTime200JSONResponse(out), nil
}
