package view

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestDocumentationGitHubURL(t *testing.T) {
	check := entity.DocumentationCheck{Provider: entity.ProviderGitHub, RepositoryURL: "https://github.com/team/repo"}
	require.Equal(t, new("https://github.com/team/repo/blob/abc/docs/A%20%231.md"), documentationURL(check, "abc", "docs/A #1.md"))
	require.Nil(t, documentationURL(check, "abc", "../secret"))
	for _, raw := range []string{"https://example.com/team/repo", "https://user@github.com/team/repo", "https://github.com/team/repo?token=bad"} {
		check.RepositoryURL = raw
		require.Nil(t, documentationURL(check, "abc", "README.md"))
	}
}
