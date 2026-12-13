package sync

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestAccountsWithoutManifest(t *testing.T) {
	t.Parallel()
	for _, p := range []entity.Provider{entity.ProviderGitHub, entity.ProviderJiraCloud} {
		require.True(t, accountsWithoutManifest(entity.Connection{AdapterKind: entity.AdapterBuiltin, Provider: p}))
		require.False(t, accountsWithoutManifest(entity.Connection{Provider: p}))
	}
	require.False(t, accountsWithoutManifest(entity.Connection{AdapterKind: entity.AdapterBuiltin, Provider: entity.ProviderGitLab}))
}
