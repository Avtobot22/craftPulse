package adaptersdk

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// AtlassianAuthorizeURL starts 3LO at Atlassian's fixed authorization endpoint.
func AtlassianAuthorizeURL(clientID, redirectURI, state, scope string) string {
	q := url.Values{"audience": {"api.atlassian.com"}, "client_id": {clientID}, "redirect_uri": {redirectURI}, "state": {state}, "scope": {scope}, "response_type": {"code"}, "prompt": {"consent"}}
	return "https://auth.atlassian.com/authorize?" + q.Encode()
}

// ExchangeAtlassianToken handles authorization-code exchange and rotating refresh tokens.
func (c *SourceClient) ExchangeAtlassianToken(ctx context.Context, fields url.Values) (UserToken, error) {
	failure := NewError(AdapterErrorCodeAuth, "Atlassian OAuth token exchange failed")
	input := make(map[string]string, len(fields))
	for k := range fields {
		input[k] = fields.Get(k)
	}
	body, err := json.Marshal(input)
	if err != nil {
		return UserToken{}, failure
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://auth.atlassian.com/oauth/token", bytes.NewReader(body))
	if err != nil {
		return UserToken{}, failure
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	start := time.Now()
	resp, err := c.DoDirect(req, 64<<10)
	if err != nil {
		return UserToken{}, failure
	}
	var token struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Type    string `json:"token_type"`
		Expires int64  `json:"expires_in"`
	}
	if err := DecodeJSON(resp, &token); err != nil || resp.StatusCode != http.StatusOK || !strings.EqualFold(token.Type, "bearer") || token.Access == "" || token.Refresh == "" || strings.ContainsAny(token.Access+token.Refresh, " \r\n\t") || token.Expires < 1 || token.Expires > math.MaxInt64/int64(time.Second) {
		return UserToken{}, failure
	}
	expires := start.Add(time.Duration(token.Expires) * time.Second).UTC()
	return UserToken{Access: token.Access, Refresh: token.Refresh, ExpiresAt: &expires}, nil
}
