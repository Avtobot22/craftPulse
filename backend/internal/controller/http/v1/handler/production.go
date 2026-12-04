package handler

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (h *codeDetails) ImportProjectProduction(ctx context.Context, req openapi.ImportProjectProductionRequestObject) (openapi.ImportProjectProductionResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/observations", Code: entity.FieldRequired}}}
	}
	facts, err := productionConvert[[]entity.ProductionObservation](req.Body.Observations)
	if err != nil {
		return nil, err
	}
	if err := h.uc.ImportProjectProduction(ctx, s, scope, entity.ID(req.ProjectId), facts); err != nil {
		return nil, err
	}
	return openapi.ImportProjectProduction204Response{}, nil
}

func (h *codeDetails) GetProjectProduction(ctx context.Context, req openapi.GetProjectProductionRequestObject) (openapi.GetProjectProductionResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	q := entity.ProjectCITimeQuery{From: req.Params.From, To: req.Params.To}
	report, err := h.uc.ProjectProduction(ctx, s, scope, entity.ID(req.ProjectId), q)
	if err != nil {
		return nil, err
	}
	out := openapi.ProjectProductionReport{AccessLimited: report.AccessLimited, Cohorts: make([]openapi.ProductionCohort, 0, len(report.Cohorts)), Incidents: make([]openapi.ProductionIncidentEvidence, 0, len(report.Incidents))}
	for _, c := range report.Cohorts {
		item := openapi.ProductionCohort{
			Service: productionService(c.Service), Environment: c.Environment,
			Metrics: make([]openapi.ProjectCITiming, 0, len(c.Metrics)), Releases: make([]openapi.ProductionObservation, 0, len(c.Releases)),
		}
		for j := range c.Metrics {
			m := &c.Metrics[j]
			item.Metrics = append(item.Metrics, openapi.ProjectCITiming{MetricId: m.MetricID, Estimator: m.Estimator, Measure: metricValue(m.Unit, &m.Point)})
		}
		for j := range c.Releases {
			wire, err := productionConvert[openapi.ProductionObservation](&c.Releases[j])
			if err != nil {
				return nil, err
			}
			item.Releases = append(item.Releases, wire)
		}
		out.Cohorts = append(out.Cohorts, item)
	}
	for ix := range report.Incidents {
		i := &report.Incidents[ix]
		observation, err := productionConvert[openapi.ProductionObservation](&i.ProductionObservation)
		if err != nil {
			return nil, err
		}
		row := openapi.ProductionIncidentEvidence{
			Observation: observation, Services: make([]openapi.ProductionService, 0, len(i.Services)),
			Candidates: make([]openapi.ProductionCandidate, 0, len(i.Candidates)), CandidateCount: i.CandidateCount,
		}
		for _, service := range i.Services {
			row.Services = append(row.Services, productionService(service))
		}
		for j := range i.Candidates {
			d := &i.Candidates[j]
			wire, err := productionConvert[openapi.ProductionObservation](&d.ProductionObservation)
			if err != nil {
				return nil, err
			}
			row.Candidates = append(row.Candidates, openapi.ProductionCandidate{Observation: wire, Service: productionService(d.Service)})
		}
		out.Incidents = append(out.Incidents, row)
	}
	return openapi.GetProjectProduction200JSONResponse(out), nil
}

func productionService(s entity.ProductionService) openapi.ProductionService {
	return openapi.ProductionService{Id: uuid.UUID(s.ID), Name: s.Name}
}

// The ingestion and read representations of an observation use the same JSON property names.
func productionConvert[T any](value any) (T, error) {
	var out T
	raw, err := json.Marshal(value)
	if err != nil {
		return out, fmt.Errorf("encode production observation: %w", err)
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, fmt.Errorf("decode production observation: %w", err)
	}
	return out, nil
}
