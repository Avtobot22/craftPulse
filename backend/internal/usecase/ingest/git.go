package ingest

import (
	"context"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// CurrentGitDocuments reads the latest accepted document revisions from accepted pages of the Git scope.
func (u *UseCase) CurrentGitDocuments(ctx context.Context, org entity.ID, scope *entity.ConnectionScope, ids []string) (map[entity.ObjectKey]entity.SyncObjectVersion, error) {
	var out map[entity.ObjectKey]entity.SyncObjectVersion
	err := u.d.Tx.JoinOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.CurrentGitDocuments(ctx, org, scope, ids)
		return err
	})
	return out, err
}
