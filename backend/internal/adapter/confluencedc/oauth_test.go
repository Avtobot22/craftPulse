package confluencedc

import (
	"net/url"
	"slices"
	"strings"
	"testing"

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
	if err != nil {
		t.Fatal(err)
	}
	if target.Scheme != "https" || target.Host != "auth.atlassian.com" || target.Path != "/authorize" {
		t.Errorf("authorization endpoint = %s://%s%s", target.Scheme, target.Host, target.Path)
	}
	query := target.Query()
	if got := query.Get("redirect_uri"); got != request.RedirectUri {
		t.Errorf("redirect URI = %q, want %q", got, request.RedirectUri)
	}
	if got := query.Get("state"); got != request.State {
		t.Errorf("state = %q, want %q", got, request.State)
	}
	wantScopes := []string{
		"offline_access",
		"read:content-details:confluence",
		"read:page:confluence",
		"read:space:confluence",
	}
	if got := slices.Sorted(strings.FieldsSeq(query.Get("scope"))); !slices.Equal(got, wantScopes) {
		t.Errorf("scopes = %q, want %q", got, wantScopes)
	}
}
