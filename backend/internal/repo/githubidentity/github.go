// Package githubidentity authenticates a GitHub.com OAuth user's numeric account ID.
package githubidentity

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/endpoints"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const CallbackPath = "/auth/github/callback"

type Client struct {
	http   *http.Client
	config oauth2.Config
}

func New(client *http.Client, id string, secret entity.Secret, site string) *Client {
	transport := *client
	transport.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	endpoint := endpoints.GitHub
	endpoint.AuthStyle = oauth2.AuthStyleInParams
	return &Client{http: &transport, config: oauth2.Config{
		ClientID: id, ClientSecret: secret.Value(), RedirectURL: site + CallbackPath,
		Endpoint: endpoint,
	}}
}

func (c *Client) AuthorizationURL(state, verifier string) string {
	return c.config.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))
}

func (c *Client) UserID(ctx context.Context, code, verifier string) (string, error) {
	ctx = context.WithValue(ctx, oauth2.HTTPClient, c.http)
	token, err := c.config.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		// The token response can echo private request data. Keep it out of application logs.
		return "", errors.New("GitHub token exchange failed")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", http.NoBody)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("Authorization", "Bearer "+token.AccessToken)
	resp, err := c.http.Do(req)
	if err != nil {
		return "", errors.New("GitHub account lookup failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", errors.New("GitHub account lookup failed")
	}
	var profile struct {
		ID int64 `json:"id"`
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&profile); err != nil || profile.ID <= 0 {
		return "", errors.New("GitHub account has no numeric identifier")
	}
	return strconv.FormatInt(profile.ID, 10), nil
}
