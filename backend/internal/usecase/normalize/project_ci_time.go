package normalize

import (
	"context"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) ProjectCIJobTime(ctx context.Context, scope entity.Scope, org entity.ID, areas []entity.ID, q entity.ProjectCITimeQuery) (entity.ProjectCITime, error) {
	var out entity.ProjectCITime
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.ProjectCIJobTime(ctx, org, areas, scope.Objects(), q)
		return err
	})
	return out, err
}

func (u *UseCase) CIAreas(ctx context.Context, org entity.ID, areas []entity.ID) ([]entity.ID, error) {
	var out []entity.ID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.CIAreas(ctx, org, areas)
		return err
	})
	return out, err
}

func (u *UseCase) RestrictedProjectCIAttempts(ctx context.Context, scope entity.Scope, org entity.ID, areas []entity.ID, q entity.ProjectCITimeQuery) ([]entity.RestrictedObject, error) {
	var out []entity.RestrictedObject
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.RestrictedProjectCIAttempts(ctx, org, areas, scope.Objects(), q)
		return err
	})
	return out, err
}

func (u *UseCase) ProjectCIDiagnosticFacts(ctx context.Context, scope entity.Scope, org entity.ID, areas []entity.ID, q entity.ProjectCITimeQuery) ([]entity.ProjectCIRunFacts, error) {
	var out []entity.ProjectCIRunFacts
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.ProjectCIDiagnosticFacts(ctx, org, areas, scope.Objects(), q)
		return err
	})
	return out, err
}
