package normalize

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) TestHistoryAreas(ctx context.Context, org entity.ID, projects []entity.ID, q entity.TestHistoryQuery, at time.Time) ([]entity.ID, error) {
	var out []entity.ID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TestHistoryAreas(ctx, org, projects, q, at)
		return err
	})
	return out, err
}

func (u *UseCase) TestHistoryRestrictions(ctx context.Context, org entity.ID, areas []entity.ID) ([]entity.RestrictedObject, error) {
	var out []entity.RestrictedObject
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TestHistoryRestrictions(ctx, org, areas)
		return err
	})
	return out, err
}

func (u *UseCase) MonthlyTestHistory(ctx context.Context, org entity.ID, areas, allowed []entity.ID, q entity.TestHistoryQuery, until time.Time) (entity.TestHistory, error) {
	var out entity.TestHistory
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.MonthlyTestHistory(ctx, org, areas, allowed, q, until)
		return err
	})
	return out, err
}
