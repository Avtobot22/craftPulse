package view

import (
	"context"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _projectCITimeOperation = "getProjectCiTime"

func (u *UseCase) ProjectCITime(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, q entity.ProjectCITimeQuery) (entity.ProjectCITime, error) {
	if project.IsZero() || !slices.Contains(scope.Projects(), project) {
		return entity.ProjectCITime{}, entity.ErrNotFound
	}
	if !q.From.Before(q.To) || q.To.Sub(q.From) > 93*24*time.Hour {
		return entity.ProjectCITime{}, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/to", Code: entity.FieldOutOfRange}}}
	}
	var areas []entity.ID
	org := s.OrganizationID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		links, err := u.d.ProjectAreas.ProjectAreas(ctx, org, u.d.Clock.Now())
		for _, link := range links {
			if link.From == project {
				areas = append(areas, link.To)
			}
		}
		return err
	})
	if err != nil || len(areas) == 0 {
		return entity.ProjectCITime{}, err
	}
	areas, err = u.d.Code.CIAreas(ctx, org, areas)
	if err != nil || len(areas) == 0 {
		return entity.ProjectCITime{}, err
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: _projectCITimeOperation, Areas: areas})
	if err != nil {
		return entity.ProjectCITime{}, err
	}
	checked := len(areas)
	areas = slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	page := entity.TaskEventPage{}
	noteHiddenHistory(&page, len(areas) != checked, visible.Notes())
	if len(areas) == 0 {
		return entity.ProjectCITime{Notes: page.Notes}, nil
	}
	visible, err = u.timelineObjectScope(ctx, s, visible, _projectCITimeOperation, areas, entity.ObjectCIRun, false)
	if err != nil {
		return entity.ProjectCITime{}, err
	}
	noteHiddenHistory(&page, false, visible.Notes())
	areas = slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	restricted, err := u.d.Code.RestrictedProjectCIAttempts(ctx, visible, org, areas, q)
	if err != nil {
		return entity.ProjectCITime{}, err
	}
	if len(restricted) > 0 {
		visible, err = u.d.SourceRights.Decide(ctx, s, visible, entity.SourceQuery{Operation: _projectCITimeOperation, Objects: restricted})
		if err != nil {
			return entity.ProjectCITime{}, err
		}
		noteHiddenHistory(&page, false, visible.Notes())
		areas = slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	}
	if len(areas) == 0 {
		return entity.ProjectCITime{Notes: page.Notes}, nil
	}
	out, err := u.d.Code.ProjectCIJobTime(ctx, visible, org, areas, q)
	if err != nil {
		return entity.ProjectCITime{}, err
	}
	diagnostics, err := u.d.Code.ProjectCIDiagnosticFacts(ctx, visible, org, areas, q)
	if err != nil {
		return entity.ProjectCITime{}, err
	}
	out.Diagnostics = u.d.RunCalculator.CalculateProjectCIDiagnostics(diagnostics, q)
	out.Notes = page.Notes
	return out, nil
}
