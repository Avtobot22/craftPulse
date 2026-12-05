package handler

import (
	"context"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/retro"
)

type retros struct{ uc *retro.UseCase }

func (h *retros) ListRetroExperiments(ctx context.Context, req openapi.ListRetroExperimentsRequestObject) (openapi.ListRetroExperimentsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	limit, err := pageLimit(req.Params.Limit)
	if err != nil {
		return nil, err
	}
	project := entity.ID(req.ProjectId)
	bound := s.OrganizationID.String() + ":" + s.UserID.String() + ":" + project.String()
	var after entity.ID
	if raw := req.Params.Cursor; raw != nil {
		cursor, ok := decodeCursor(*raw)
		if !ok || cursor.Kind != "retro_experiments" || cursor.Name != bound || cursor.ID == uuid.Nil {
			return nil, errMalformedPage
		}
		after = entity.ID(cursor.ID)
	}
	page, err := h.uc.List(ctx, s, scope, project, after, limit)
	if err != nil {
		return nil, err
	}
	out := openapi.RetroExperimentPage{
		Data: make([]openapi.RetroExperiment, len(page.Items)), AccessLimited: page.AccessLimited, CanManage: page.CanManage,
	}
	for i := range page.Items {
		out.Data[i] = retroExperiment(&page.Items[i])
	}
	if page.Next != nil {
		out.NextCursor = new(encodeCursor(cursorData{Kind: "retro_experiments", Name: bound, ID: uuid.UUID(*page.Next)}))
	}
	return openapi.ListRetroExperiments200JSONResponse(out), nil
}

func (h *retros) CreateRetroExperiment(ctx context.Context, req openapi.CreateRetroExperimentRequestObject) (openapi.CreateRetroExperimentResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, errMalformedForm
	}
	in := req.Body
	v, err := h.uc.Create(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.Params.IdempotencyKey), entity.RetroInput{
		EvidenceMR: entity.ID(in.EvidenceMrId), Change: in.Change, Hypothesis: in.Hypothesis,
		Baseline: retroPeriodInput(in.Baseline), FollowUp: retroPeriodInput(in.FollowUp),
	})
	if err != nil {
		return nil, err
	}
	return openapi.CreateRetroExperiment201JSONResponse(retroExperiment(&v)), nil
}

func retroPeriodInput(p openapi.RetroPeriodInput) entity.RetroPeriodInput {
	return entity.RetroPeriodInput{SprintID: (*entity.ID)(p.SprintId), From: p.From, To: p.To}
}

func (h *retros) DecideRetroExperiment(ctx context.Context, req openapi.DecideRetroExperimentRequestObject) (openapi.DecideRetroExperimentResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, errMalformedForm
	}
	e, err := h.uc.Decide(ctx, s, scope, entity.ID(req.ProjectId), entity.ID(req.ExperimentId), entity.RetroDecisionInput{
		Outcome: string(req.Body.Outcome), Reason: req.Body.Reason,
	})
	if err != nil {
		return nil, err
	}
	return openapi.DecideRetroExperiment200JSONResponse(retroExperiment(&e)), nil
}

func retroExperiment(e *entity.RetroExperiment) openapi.RetroExperiment {
	w := &e.Evidence
	out := openapi.RetroExperiment{
		Id: uuid.UUID(e.ID), ProjectId: uuid.UUID(e.ProjectID), CreatedBy: uuid.UUID(e.CreatedBy), CreatedAt: e.CreatedAt,
		Change: e.Input.Change, Hypothesis: e.Input.Hypothesis, Baseline: retroPeriod(e.Baseline), FollowUp: retroPeriod(e.FollowUp),
		Evidence: openapi.RetroEvidence{
			AreaId: uuid.UUID(w.AreaID), MrId: uuid.UUID(w.MRID), Title: w.Title, HeadSha: w.HeadSHA,
			WaitKind: openapi.RetroEvidenceWaitKind(w.Kind), Since: w.Since, WaitSeconds: w.WaitSeconds, FallbackOpen: w.FallbackOpen,
			ObservedAt: w.ObservedAt, EventId: uuidPtr(w.EventID),
		},
	}
	if c := e.Comparison; c != nil {
		out.Comparison = &openapi.RetroComparison{
			Method: c.Method, ResponseKind: openapi.RetroComparisonResponseKind(c.ResponseKind), ObservationSeconds: c.ObservationSeconds,
			KnowledgeSequence: c.KnowledgeSequence, MeasuredAt: c.MeasuredAt, ObservationEndsAt: c.ObservationEndsAt,
			Baseline: retroSample(c.Baseline), FollowUp: retroSample(c.FollowUp),
			ResponseRateDelta: c.ResponseRateDelta, MedianSecondsDelta: c.MedianSecondsDelta, LowSample: c.LowSample,
		}
	}
	if d := e.Decision; d != nil {
		out.Decision = &openapi.RetroDecision{Outcome: openapi.RetroDecisionOutcome(d.Outcome), Reason: d.Reason, DecidedAt: d.DecidedAt, DecidedBy: uuid.UUID(d.DecidedBy)}
	}
	return out
}

func retroPeriod(p entity.RetroPeriod) openapi.RetroPeriod {
	out := openapi.RetroPeriod{From: p.From, To: p.To, SprintId: uuidPtr(p.SprintID)}
	if p.SprintName != "" {
		out.SprintName = &p.SprintName
	}
	return out
}

func retroSample(s entity.RetroSample) openapi.RetroReviewSample {
	return openapi.RetroReviewSample{
		Coverage: openapi.RetroCoverage(s.Coverage), Eligible: s.Eligible, Measured: s.Measured, Responded: s.Responded,
		Missing: s.Missing, Pending: s.Pending, ResponseRate: s.ResponseRate, MedianSeconds: s.MedianSeconds,
		HistoryIncomplete: &s.HistoryIncomplete,
	}
}
