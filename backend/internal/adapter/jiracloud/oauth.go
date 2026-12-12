package jiracloud

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const jiraReadScopes = "read:jira-work read:jira-user offline_access"

type oauthClient struct {
	ID     string `json:"client_id"`
	Secret string `json:"client_secret"`
}

func jiraOAuthClient(ctx context.Context, call adaptersdk.Call) (oauthClient, error) {
	var c oauthClient
	secret, err := call.Credential(ctx, adaptersdk.CredentialsInputPurposeOauthClient)
	if errors.Is(err, adaptersdk.ErrNoCredential) {
		return c, adaptersdk.NewError(adaptersdk.AdapterErrorCodeNotSupported, "Jira OAuth client is not configured")
	}
	if err != nil {
		return c, err
	}
	if json.Unmarshal([]byte(secret), &c) != nil || c.ID == "" || c.Secret == "" || strings.ContainsAny(c.ID+c.Secret, " \r\n\t") {
		return oauthClient{}, invalidRequest("Jira OAuth client is not configured")
	}
	return c, nil
}

func (*Adapter) AuthorizeURL(ctx context.Context, call adaptersdk.Call, in adaptersdk.AuthorizeUrlInput) (adaptersdk.AuthorizeUrlResult, error) {
	redirect, err := url.Parse(in.RedirectUri)
	if err != nil || redirect.Scheme != "https" || redirect.Host == "" || redirect.User != nil || redirect.Fragment != "" || redirect.RawQuery != "" || len(in.State) < 16 {
		return adaptersdk.AuthorizeUrlResult{}, invalidRequest("invalid Jira authorization request")
	}
	if _, _, err := call.BoundSource(ctx); err != nil {
		return adaptersdk.AuthorizeUrlResult{}, err
	}
	client, err := jiraOAuthClient(ctx, call)
	if err != nil {
		return adaptersdk.AuthorizeUrlResult{}, err
	}
	return adaptersdk.AuthorizeUrlResult{Url: adaptersdk.AtlassianAuthorizeURL(client.ID, in.RedirectUri, in.State, jiraReadScopes)}, nil
}

func (a *Adapter) exchangeToken(ctx context.Context, call adaptersdk.Call, fields url.Values) (adaptersdk.UserToken, error) {
	client, err := jiraOAuthClient(ctx, call)
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	fields.Set("client_id", client.ID)
	fields.Set("client_secret", client.Secret)
	return a.client.ExchangeAtlassianToken(ctx, fields)
}

func (a *Adapter) ExchangeCode(ctx context.Context, call adaptersdk.Call, code, redirectURI string) (adaptersdk.UserToken, error) {
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	if !_cloudID.MatchString(binding.InstanceKey) {
		return adaptersdk.UserToken{}, invalidRequest("Jira Cloud site ID must be confirmed by probe")
	}
	tok, err := a.exchangeToken(ctx, call, url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {redirectURI}})
	if err != nil {
		return adaptersdk.UserToken{}, err
	}
	user := accessUser{client: a.client, gate: &accessGate{slots: make(chan struct{}, 1)}, base: _oauthGateway + binding.InstanceKey, token: tok.Access}
	var actor jiraAccount
	if err := user.get(ctx, "oauth_account", _api+"myself", &actor); err != nil {
		return adaptersdk.UserToken{}, err
	}
	if actor.AccountID == "" || !actor.Active {
		return adaptersdk.UserToken{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeAuth, "Jira did not confirm the OAuth account for this site")
	}
	tok.AccountNativeID = actor.AccountID
	return tok, nil
}
