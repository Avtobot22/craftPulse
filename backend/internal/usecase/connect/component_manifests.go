package connect

import (
	"context"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// ComponentManifests calls only a connection that actually verified discovery for this repository.
func (u *UseCase) ComponentManifests(ctx context.Context, org, area entity.ID) ([]entity.BuildManifestEvidence, error) {
	sources, err := u.AreaSources(ctx, org, []entity.ID{area})
	if err != nil {
		return nil, err
	}
	for i := range sources {
		s := &sources[i]
		if !s.ComponentManifestDiscovery || !s.Active || s.Kind != entity.ScopeRepository || s.ConnectionStatus != entity.ConnectionActive {
			continue
		}
		caller, ok := u.d.Adapters.(interface {
			ComponentManifests(context.Context, entity.AdapterTarget, entity.ScopeRef) ([]entity.BuildManifestEvidence, error)
		})
		if !ok {
			return nil, entity.ErrNotFound
		}
		var out []entity.BuildManifestEvidence
		err = u.call(ctx, org, s.ConnectionID, entity.OpDiscoverManifests, func(ctx context.Context, target entity.AdapterTarget) error {
			var e error
			out, e = caller.ComponentManifests(ctx, target, entity.ScopeRef{Kind: s.Kind, NativeScopeID: s.NativeScopeID})
			return e
		})
		return out, err
	}
	return nil, entity.ErrNotFound
}
