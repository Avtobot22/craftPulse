package handler

import (
	"context"
	"encoding/json"
	"math"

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
		AccessLimited: len(page.Notes) > 0, AccessNotes: accessNotes(page.Notes), Diagnostics: ciDiagnosticPayload(page.Diagnostics),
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

func ciDiagnosticPayload(page entity.ProjectCIDiagnostics) *openapi.ProjectCIDiagnostics {
	out := &openapi.ProjectCIDiagnostics{
		Timings:    make([]openapi.ProjectCITiming, 0, len(page.Timings)),
		RetryFlips: make([]openapi.ProjectCIRetryFlip, 0, len(page.RetryFlips)), Scheduled: make([]openapi.ProjectCIScheduled, 0, len(page.Scheduled)),
		ComparableJobs: page.ComparableJobs, FlippedJobs: page.FlippedJobs, ScheduledUnknown: page.ScheduledUnknown,
	}
	for i := range page.Timings {
		row := &page.Timings[i]
		out.Timings = append(out.Timings, openapi.ProjectCITiming{
			MetricId: row.MetricID, Estimator: row.Estimator,
			Measure: metricValue(row.Unit, &row.Point), ExamplePipelineId: ciTimingExample(row),
		})
	}
	for i := range page.RetryFlips {
		row := &page.RetryFlips[i]
		out.RetryFlips = append(out.RetryFlips, openapi.ProjectCIRetryFlip{
			PipelineId: uuid.UUID(row.RunID), SourceName: row.SourceName,
			FailedId: uuid.UUID(row.Failed), PassedId: uuid.UUID(row.Passed), FailedAt: row.FailedAt, PassedAt: row.PassedAt,
			Sha: row.SHA, JobKey: row.JobKey, Config: row.Config, Before: row.Before, After: row.After, FailureReason: row.FailureReason,
			RetrySeconds: row.RetrySeconds,
		})
	}
	for i := range page.Scheduled {
		row := &page.Scheduled[i]
		out.Scheduled = append(out.Scheduled, openapi.ProjectCIScheduled{
			AreaId: uuid.UUID(row.AreaID), ExamplePipelineId: uuid.UUID(row.ExampleRunID),
			SourceName: row.SourceName, Workflow: row.Workflow, Ref: row.Ref, Config: row.Config, Runs: row.Runs, Timed: row.Timed,
			Outcomes: row.Outcomes, P50: row.P50, P85: row.P85, P95: row.P95,
		})
	}
	return out
}

func ciTimingExample(row *entity.SeriesPoint) *uuid.UUID {
	var chosen *entity.Contribution
	delta := math.Inf(1)
	for i := range row.Contributions {
		c := &row.Contributions[i]
		if c.Role != entity.RoleNumerator || c.Value == nil {
			continue
		}
		if row.Value == nil || row.MetricID == "I13" {
			if chosen == nil || *c.Value > *chosen.Value {
				chosen = c
			}
			continue
		}
		if next := math.Abs(*c.Value - *row.Value); next < delta {
			delta, chosen = next, c
		}
	}
	if chosen != nil {
		var evidence struct {
			RunID uuid.UUID `json:"run_id"`
		}
		if json.Unmarshal(chosen.Evidence, &evidence) == nil && evidence.RunID != uuid.Nil {
			return &evidence.RunID
		}
	}
	return nil
}
