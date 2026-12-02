package confluencedc

import (
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func TestCloudAuthorizationUsesGranularReadScopes(t *testing.T) {
	t.Parallel()

	request := adaptersdk.AuthorizeUrlInput{
		RedirectUri: "https://craftpulse.example/source-links/callback",
		State:       "test-verifier-state",
	}
	raw := NewCloud(nil).authorizationURL("https://wiki.example", "qa-oauth-client", request)
	target, err := url.Parse(raw)
	require.NoError(t, err)
	assert.Equal(t, "https", target.Scheme)
	assert.Equal(t, "auth.atlassian.com", target.Host)
	assert.Equal(t, "/authorize", target.Path)
	query := target.Query()
	assert.Equal(t, request.RedirectUri, query.Get("redirect_uri"))
	assert.Equal(t, request.State, query.Get("state"))
	assert.ElementsMatch(t, []string{
		"offline_access",
		"read:space:confluence",
		"read:page:confluence",
		"read:content-details:confluence",
	}, strings.Fields(query.Get("scope")))
}
