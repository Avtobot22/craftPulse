package normalize

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *Repo) TestHistoryAreas(ctx context.Context, org entity.ID, projects []entity.ID, q entity.TestHistoryQuery, at time.Time) ([]entity.ID, error) {
	rows, err := r.q(ctx).TestHistoryScopeAreas(ctx, TestHistoryScopeAreasParams{OrganizationID: uuid.UUID(org), Projects: ids(projects), At: at, Kind: q.Kind, ScopeID: uuid.UUID(q.ID)})
	out := make([]entity.ID, len(rows))
	for i, id := range rows {
		out[i] = entity.ID(id)
	}
	return out, err
}

func (r *Repo) TestHistoryRestrictions(ctx context.Context, org entity.ID, areas []entity.ID) ([]entity.RestrictedObject, error) {
	rows, err := r.q(ctx).TestHistoryRestrictions(ctx, TestHistoryRestrictionsParams{OrganizationID: uuid.UUID(org), Areas: ids(areas)})
	out := make([]entity.RestrictedObject, len(rows))
	for i, row := range rows {
		out[i] = entity.RestrictedObject{ID: entity.ID(row.ID), AreaID: entity.ID(row.AreaID), Kind: entity.ObjectKind(row.ObjectKind), NativeNS: row.NativeNs, NativeID: row.NativeID}
	}
	return out, err
}

func (r *Repo) MonthlyTestHistory(ctx context.Context, org entity.ID, areas, allowed []entity.ID, q entity.TestHistoryQuery, until time.Time) (entity.TestHistory, error) {
	args := MonthlyTestHistoryParams{OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), Since: q.Month, PriorMonth: q.Month.AddDate(0, -1, 0), HistoryStart: q.Month.AddDate(0, -5, 0), Until: until}
	if q.Kind == "service" {
		args.ServiceID = nullID(&q.ID)
	}
	row, err := r.q(ctx).MonthlyTestHistory(ctx, args)
	if err != nil {
		return entity.TestHistory{}, err
	}
	out := entity.TestHistory{Reports: row.Runs, Cases: row.CasesSeen, NewCases: row.NewCases, FailingCases: row.FailedCases}
	out.MappedCases = row.MappedCases
	if err := json.Unmarshal(row.CaseProfiles, &out.CaseProfiles); err != nil {
		return entity.TestHistory{}, err
	}
	if err := json.Unmarshal(row.Attention, &out.Attention); err != nil {
		return entity.TestHistory{}, err
	}
	if err := json.Unmarshal(row.Months, &out.Months); err != nil {
		return entity.TestHistory{}, err
	}
	err = json.Unmarshal(row.Coverage, &out.Coverage)
	return out, err
}
