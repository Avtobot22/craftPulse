package normalize

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// TaskHierarchyChildren returns candidate identities. The caller must authorize them before reading task data.
func (u *UseCase) TaskHierarchyChildren(ctx context.Context, org entity.ID, parents []entity.ID, seq int64, asOf time.Time) ([]entity.ID, error) {
	if len(parents) == 0 {
		return nil, nil
	}
	var out []entity.ID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TaskHierarchyChildren(ctx, org, parents, seq, asOf)
		return err
	})
	return out, err
}

func (u *UseCase) TaskHierarchyHistory(ctx context.Context, org entity.ID, parent entity.LinkEnd, seq int64, since, asOf time.Time) ([]entity.ID, error) {
	var out []entity.ID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TaskHierarchyHistory(ctx, org, parent, seq, since, asOf)
		return err
	})
	return out, err
}

// TaskHierarchyFacts reads only identities already granted by the current source-access decision.
func (u *UseCase) TaskHierarchyFacts(ctx context.Context, scope entity.Scope, org entity.ID, allowed []entity.ID, seq int64, asOf time.Time) (entity.AreaFacts, error) {
	if len(allowed) == 0 {
		return entity.AreaFacts{}, nil
	}
	var out entity.AreaFacts
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TaskHierarchyFacts(ctx, org, scope.Areas(), allowed, seq, asOf)
		return err
	})
	return out, err
}
