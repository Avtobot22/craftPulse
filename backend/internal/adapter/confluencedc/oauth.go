package confluencedc

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_oauthAuthorize    = "/rest/oauth2/latest/authorize"
	_oauthExchangePath = "/rest/oauth2/latest/token"
	_currentUser       = "/rest/api/user/current"
	_readScope         = "READ"
	_cloudReadScopes   = "offline_access read:space:confluence read:page:confluence read:content-details:confluence"
)

type oauthClient struct {
	ID     string `json:"client_id"`
	Secret string `json:"client_secret"`
}

type oauthToken struct {
	Access    string `json:"access_token"`
	Refresh   string `json:"refresh_token"`
	Type      string `json:"token_type"`
	Scope     string `json:"scope"`
	ExpiresIn int64  `json:"expires_in"`
}

func (*Adapter) RequiresUserOAuth() bool { return true }

func (a *Adapter) AuthorizeURL(ctx context.Context, call adaptersdk.Call, in adaptersdk.AuthorizeUrlInput) (adaptersdk.AuthorizeUrlResult, error) {
	if !validRedirectURI(in.RedirectUri) || len(in.State) < 16 || len(in.State) > 255 {
		return adaptersdk.AuthorizeUrlResult{}, invalidRequest("Confluence requires a redirect URI and state")
	}
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return adaptersdk.AuthorizeUrlResult{}, err
	}
	client, err := readOAuthClient(ctx, call)
	if err != nil {
		return adaptersdk.AuthorizeUrlResult{}, err
	}
	return adaptersdk.AuthorizeUrlResult{Url: a.authorizationURL(binding.BaseURL, client.ID, in)}, nil
}

func (a *Adapter) authorizationURL(baseURL, clientID string, in adaptersdk.AuthorizeUrlInput) string {
	if a.cloud {
		return adaptersdk.AtlassianAuthorizeURL(clientID, in.RedirectUri, in.State, _cloudReadScopes)
	}
	query := url.Values{
		"client_id": {clientID}, "redirect_uri": {in.RedirectUri},
		"response_type": {"code"}, "state": {in.State}, "scope": {_readScope},
	}

	return baseURL + _oauthAuthorize + "?" + query.Encode()
}

func (a *Adapter) ExchangeCode(ctx context.Context, call adaptersdk.Call, code, redirectURI string) (adaptersdk.UserToken, error) {
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()
	if !validRedirectURI(redirectURI) || len(code) > 2048 {
		return adaptersdk.UserToken{}, invalidRequest("invalid Confluence OAuth parameters")
	}
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	client, err := readOAuthClient(ctx, call)
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	form := url.Values{
		"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {redirectURI},
	}
	tok, err := a.exchange(ctx, binding, client, form, "")
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	s := source{client: a.client, binding: binding, token: tok.Access}
	actor, err := s.userIdentity(ctx)
	if err != nil || !validAccount(actor) {
		return adaptersdk.UserToken{}, oauthFailure()
	}
	tok.AccountNativeID = actor
	return tok, nil
}

func readOAuthClient(ctx context.Context, call adaptersdk.Call) (oauthClient, error) {
	var val oauthClient
	secret, err := call.Credential(ctx, adaptersdk.CredentialsInputPurposeOauthClient)
	if err != nil {
		return val, err
	}
	if err := json.Unmarshal([]byte(secret), &val); err != nil || !validToken(val.ID) || !validToken(val.Secret) {
		return oauthClient{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeAuth, "invalid Confluence OAuth client credentials")
	}
	return val, nil
}

func (a *Adapter) exchange(ctx context.Context, binding adaptersdk.SourceBinding, client oauthClient, form url.Values, previousRefresh string) (adaptersdk.UserToken, error) {
	form.Set("client_id", client.ID)
	form.Set("client_secret", client.Secret)
	if a.cloud {
		return a.client.ExchangeAtlassianToken(ctx, form)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, binding.BaseURL+_oauthExchangePath, strings.NewReader(form.Encode()))
	if err != nil {
		return adaptersdk.UserToken{}, oauthFailure()
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	start := time.Now()
	resp, err := a.client.DoDirect(req, 64<<10) //nolint:bodyclose // DecodeJSON closes the body.
	if err != nil {
		return adaptersdk.UserToken{}, oauthFailure()
	}
	var payload oauthToken
	if err := adaptersdk.DecodeJSON(resp, &payload); err != nil || resp.StatusCode != http.StatusOK {
		return adaptersdk.UserToken{}, oauthFailure()
	}
	if payload.Refresh == "" {
		payload.Refresh = previousRefresh
	}
	if !strings.EqualFold(payload.Type, "Bearer") || (payload.Scope != "" && payload.Scope != _readScope) ||
		!validToken(payload.Access) || !validToken(payload.Refresh) ||
		payload.ExpiresIn <= 0 || payload.ExpiresIn > math.MaxInt64/int64(time.Second) {
		return adaptersdk.UserToken{}, oauthFailure()
	}
	expires := start.Add(time.Duration(payload.ExpiresIn) * time.Second).UTC()
	return adaptersdk.UserToken{Access: payload.Access, Refresh: payload.Refresh, ExpiresAt: &expires}, nil
}

func oauthFailure() error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeAuth, "Confluence OAuth token exchange failed")
}

func validRedirectURI(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && !strings.Contains(raw, "#")
}

func validAccount(key string) bool {
	return key != "" && strings.TrimSpace(key) == key && fits(key, 255)
}
