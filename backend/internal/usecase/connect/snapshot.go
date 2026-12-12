package connect

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) Snapshot(ctx context.Context, org, connection entity.ID, native, sha string, since *time.Time, heads []string) (entity.Snapshot, error) {
	var out entity.Snapshot
	caller, ok := u.d.Adapters.(interface {
		Snapshot(context.Context, entity.AdapterTarget, string, string, *time.Time, []string) (entity.Snapshot, error)
	})
	if !ok {
		return out, entity.ErrNotFound
	}
	err := u.call(ctx, org, connection, entity.OpFetch, func(ctx context.Context, t entity.AdapterTarget) error {
		if t.Kind != entity.AdapterBuiltin || (t.Provider != entity.ProviderGitHub && t.Provider != entity.ProviderGitLab) {
			return entity.ErrNotFound
		}
		var err error
		out, err = caller.Snapshot(ctx, t, native, sha, since, heads)
		return err
	})
	return out, err
}
