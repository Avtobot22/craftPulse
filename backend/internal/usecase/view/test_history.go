package view

import (
	"context"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) TestHistory(ctx context.Context, s entity.Subject, scope entity.Scope, q entity.TestHistoryQuery) (entity.TestHistory, error) {
	var permitted []entity.ID
	switch q.Kind {
	case "project":
		permitted = scope.Projects()
	case "service":
		permitted = scope.Services()
	case "team":
		permitted = scope.Teams()
	}
	if !slices.Contains(permitted, q.ID) {
		return entity.TestHistory{}, entity.ErrNotFound
	}
	now := u.d.Clock.Now().UTC()
	if q.Month.IsZero() || q.Month.After(now) {
		return entity.TestHistory{}, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/month", Code: entity.FieldOutOfRange}}}
	}
	until := q.Month.AddDate(0, 1, 0)
	if until.After(now) {
		until = now
	}
	areas, err := u.d.Code.TestHistoryAreas(ctx, s.OrganizationID, scope.Projects(), q, now)
	if err != nil || len(areas) == 0 {
		return entity.TestHistory{}, err
	}
	const op = "getTestHistory"
	scope, err = u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: op, Areas: areas})
	if err != nil {
		return entity.TestHistory{}, err
	}
	limited := scope.Limited() || slices.ContainsFunc(areas, func(id entity.ID) bool { return !scope.Area(id) })
	areas = slices.DeleteFunc(areas, func(id entity.ID) bool { return !scope.Area(id) })
	objects, err := u.d.Code.TestHistoryRestrictions(ctx, s.OrganizationID, areas)
	if err != nil {
		return entity.TestHistory{}, err
	}
	if len(objects) > 0 {
		scope, err = u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: op, Objects: objects})
		if err != nil {
			return entity.TestHistory{}, err
		}
		areas = slices.DeleteFunc(areas, func(id entity.ID) bool { return !scope.Area(id) })
	}
	result, err := u.d.Code.MonthlyTestHistory(ctx, s.OrganizationID, areas, scope.Objects(), q, until)
	result.Limited = limited || scope.Limited()
	return result, err
}
