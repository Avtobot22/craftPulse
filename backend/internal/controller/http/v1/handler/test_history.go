package handler

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (h *codeDetails) GetTestHistory(ctx context.Context, req openapi.GetTestHistoryRequestObject) (openapi.GetTestHistoryResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	month, err := time.Parse("2006-01", req.Params.Month)
	if err != nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/month", Code: entity.FieldOutOfRange}}}
	}
	history, err := h.uc.TestHistory(ctx, s, scope, entity.TestHistoryQuery{Month: month, Kind: string(req.Params.ScopeKind), ID: entity.ID(req.Params.ScopeId)})
	if err != nil {
		return nil, err
	}
	out := openapi.TestHistory{JunitRuns: history.Reports, CasesSeen: history.Cases, NewCases: history.NewCases, FailingCases: history.FailingCases, AccessLimited: history.Limited, Coverage: make([]openapi.CoverageChange, 0, len(history.Coverage))}
	out.MappedCases = history.MappedCases
	out.CaseProfiles = make([]openapi.TestCaseProfile, 0, len(history.CaseProfiles))
	for i := range history.CaseProfiles {
		p := &history.CaseProfiles[i]
		out.CaseProfiles = append(out.CaseProfiles, openapi.TestCaseProfile{CaseId: uuid.UUID(p.CaseID), Name: p.Name, Repository: p.Repository, Config: p.Config, Jobs: p.Jobs, LatestRun: uuid.UUID(p.LatestRun), Executions: p.Executions, Failures: p.Failures, Runs: p.Runs, Timed: p.Timed, P50Ms: p.P50MS, P95Ms: p.P95MS, MaxMs: p.MaxMS})
	}
	out.Attention = make([]openapi.TestAttention, 0, len(history.Attention))
	for _, f := range history.Attention {
		out.Attention = append(out.Attention, openapi.TestAttention{CaseId: uuid.UUID(f.CaseID), Name: f.Name, Repository: f.Repository, FailedRuns: f.FailedRuns, LastFailure: uuid.UUID(f.LastFailure), FailedAt: f.FailedAt, MixedFailure: uuidPtr(f.MixedFailure), MixedPass: uuidPtr(f.MixedPass)})
	}
	out.Months = make([]openapi.TestHistoryMonth, 0, len(history.Months))
	for _, m := range history.Months {
		out.Months = append(out.Months, openapi.TestHistoryMonth{Month: m.Month, Runs: m.Runs, Seen: m.Seen, Added: m.Added})
	}
	for i := range history.Coverage {
		row := &history.Coverage[i]
		item := openapi.CoverageChange{Repository: row.Repository, Ref: row.Ref, Path: row.Path, Producer: row.Producer, Current: coverageSample(row.Current)}
		if row.Previous != nil {
			item.Previous = new(coverageSample(*row.Previous))
		}
		out.Coverage = append(out.Coverage, item)
	}
	return openapi.GetTestHistory200JSONResponse(out), nil
}

func coverageSample(p entity.CoverageSample) openapi.CoverageSample {
	return openapi.CoverageSample{Run: uuid.UUID(p.Run), At: p.At, Covered: p.Covered, Total: p.Total}
}
