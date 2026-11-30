package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_confluenceCode           = "fixture-dc-code"
	_confluenceRefusedCode    = "fixture-dc-code-refused"
	_confluenceRedirect       = "https://craftpulse.example/callback"
	_confluenceClientID       = "fixture-dc-client"
	_confluenceClientSecret   = "fixture-dc-client-secret"
	_confluenceRefreshToken   = "fixture-dc-refresh"
	_confluenceRotatedToken   = "fixture-dc-rotated"
	_confluenceRotatedRefresh = "fixture-dc-rotated-refresh"
	_confluenceAccount        = "fixture-user"
)

func (f *confluenceFixture) oauth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "" ||
		r.ParseForm() != nil || r.PostForm.Get("client_id") != _confluenceClientID ||
		r.PostForm.Get("client_secret") != _confluenceClientSecret {
		writeConfluenceResponse(w, http.StatusBadRequest, f.responses["oauth_denied"])
		return
	}
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		f.exchangeCalls.Add(1)
		if r.PostForm.Get("code") == _confluenceCode && r.PostForm.Get("redirect_uri") == _confluenceRedirect {
			writeConfluenceResponse(w, http.StatusOK, f.responses["oauth_exchange"])
			return
		}
	case "refresh_token":
		if f.refreshDelay.Load() {
			select {
			case <-r.Context().Done():
				return
			case <-time.After(100 * time.Millisecond):
			}
		}
		if f.refreshCalls.Add(1) == 1 && !f.refuseRefresh.Load() && r.PostForm.Get("refresh_token") == _confluenceRefreshToken {
			writeConfluenceResponse(w, http.StatusOK, f.responses["oauth_refresh"])
			return
		}
	}
	writeConfluenceResponse(w, http.StatusBadRequest, f.responses["oauth_denied"])
}

func writeConfluenceResponse(w http.ResponseWriter, status int, body json.RawMessage) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func putConfluenceClient(t *testing.T, e gitLabTestEnv) {
	t.Helper()
	secret := `{"client_id":"` + _confluenceClientID + `","client_secret":"` + _confluenceClientSecret + `"}`
	status, body := e.call(t, http.MethodPut, "credentials", adaptersdk.CredentialsInput{
		Purpose: adaptersdk.CredentialsInputPurposeOauthClient, Secret: &secret,
	})
	require.Equal(t, http.StatusNoContent, status, string(body))
	require.Empty(t, body)
}

func confluenceCode(e gitLabTestEnv, code string) adaptersdk.CredentialsInput {
	return adaptersdk.CredentialsInput{
		Purpose: adaptersdk.CredentialsInputPurposeUserToken, UserId: &e.target.CheckAccess.UserId,
		OauthCode: &code, RedirectUri: new(_confluenceRedirect),
	}
}

func linkConfluenceUser(t *testing.T, e gitLabTestEnv) {
	t.Helper()
	putConfluenceClient(t, e)
	status, body := e.call(t, http.MethodPut, "credentials", confluenceCode(e, _confluenceCode))
	require.Equal(t, http.StatusNoContent, status, string(body))
	require.Empty(t, body)
}

func confluenceAccess(t *testing.T, e gitLabTestEnv, in adaptersdk.CheckAccessInput) adaptersdk.CheckAccessResult {
	t.Helper()
	status, body := e.call(t, http.MethodPost, "check-access", in)
	require.Equal(t, http.StatusOK, status, string(body))
	assertNoConfluenceSecrets(t, string(body))
	var access adaptersdk.CheckAccessResult
	require.NoError(t, json.Unmarshal(body, &access))
	require.Len(t, access.Decisions, len(in.Items))
	assert.Equal(t, adaptersdk.CheckAccessResultModeUserToken, access.Mode)
	assert.Equal(t, new(60), access.MaxAgeSeconds)
	assert.False(t, access.CheckedAt.IsZero())
	return access
}

func confluencePage(id string) adaptersdk.AccessItem {
	return adaptersdk.AccessItem{
		ItemKind: adaptersdk.AccessItemItemKindObject, ObjectKind: new(adaptersdk.AccessItemObjectKindDocument), NativeId: id,
	}
}

func assertNoConfluenceSecrets(t *testing.T, value string) {
	t.Helper()
	for _, secret := range []string{
		_confluenceCode, _confluenceRefusedCode, _confluenceClientSecret, _confluenceUserToken,
		_confluenceRefreshToken, _confluenceRotatedToken, _confluenceRotatedRefresh,
	} {
		assert.NotContains(t, value, secret)
	}
}

func TestContract_ConfluenceDCOAuthAccess(t *testing.T) {
	t.Parallel()
	e, f := newConfluenceTestEnv(t)
	e.probe(t)
	in := *e.target.CheckAccess
	in.Items = append(in.Items, confluencePage("101"), confluencePage("104"))
	access := confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, access.Decisions[0].Decision)
	assert.Equal(t, new("confluence_user_token_missing"), access.Decisions[0].ReasonCode)

	putConfluenceClient(t, e.gitLabTestEnv)
	checkConfluenceAuthorize(t, e.gitLabTestEnv)
	status, body := e.call(t, http.MethodPut, "credentials", adaptersdk.CredentialsInput{
		Purpose: adaptersdk.CredentialsInputPurposeUserToken, UserId: &in.UserId, Secret: new(_confluenceUserToken),
	})
	require.Equal(t, http.StatusBadRequest, status, string(body))
	assertNoConfluenceSecrets(t, string(body))

	status, body = e.call(t, http.MethodPut, "credentials", confluenceCode(e.gitLabTestEnv, _confluenceRefusedCode))
	require.Equal(t, http.StatusForbidden, status, string(body))
	var failure adaptersdk.AdapterError
	require.NoError(t, json.Unmarshal(body, &failure))
	assert.Equal(t, adaptersdk.AdapterErrorCodeAuth, failure.Code)
	assertNoConfluenceSecrets(t, string(body))
	assert.NotContains(t, string(body), "invalid_grant")

	status, body = e.call(t, http.MethodPut, "credentials", confluenceCode(e.gitLabTestEnv, _confluenceCode))
	require.Equal(t, http.StatusNoContent, status, string(body))
	require.Empty(t, body)
	assert.EqualValues(t, 2, f.exchangeCalls.Load())
	assertConfluenceTokenStored(t, e)

	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, access.Decisions[0].Decision)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, access.Decisions[1].Decision)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, access.Decisions[2].Decision)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, access.Decisions[3].Decision)

	f.spaceStatus.Store(http.StatusForbidden)
	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, access.Decisions[0].Decision)
	f.spaceStatus.Store(http.StatusNotFound)
	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, access.Decisions[0].Decision)
	f.spaceStatus.Store(0)

	in.Items = []adaptersdk.AccessItem{confluencePage("999"), in.Items[0]}
	f.pageSlow.Store(true)
	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, access.Decisions[0].Decision)
	assert.Equal(t, new("confluence_access_deadline"), access.Decisions[0].ReasonCode)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, access.Decisions[1].Decision)

	for _, status := range []int32{http.StatusForbidden, http.StatusNotFound} {
		f.userStatus.Store(status)
		access = confluenceAccess(t, e.gitLabTestEnv, in)
		for _, decision := range access.Decisions {
			assert.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, decision.Decision)
			assert.Equal(t, new("confluence_user_unverified"), decision.ReasonCode)
		}
	}
	f.userStatus.Store(0)

	f.userRevoked.Store(true)
	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, access.Decisions[0].Decision)
	assert.Equal(t, new("token_expired"), access.Decisions[0].ReasonCode)
	for range 2 {
		status, body := e.call(t, http.MethodDelete, "credentials?user_id="+in.UserId.String(), nil)
		require.Equal(t, http.StatusNoContent, status, string(body))
		require.Empty(t, body)
	}
	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, new("confluence_user_token_missing"), access.Decisions[0].ReasonCode)
	assert.Contains(t, e.logs.String(), in.UserId.String())
	assertNoConfluenceSecrets(t, e.logs.String())
}

func checkConfluenceAuthorize(t *testing.T, e gitLabTestEnv) {
	t.Helper()
	const state = "fixture-confluence-oauth-state"
	status, body := e.call(t, http.MethodPost, "authorize-url", adaptersdk.AuthorizeUrlInput{
		UserId: e.target.CheckAccess.UserId, State: state, RedirectUri: _confluenceRedirect,
	})
	require.Equal(t, http.StatusOK, status, string(body))
	assertNoConfluenceSecrets(t, string(body))
	var result adaptersdk.AuthorizeUrlResult
	require.NoError(t, json.Unmarshal(body, &result))
	target, err := url.Parse(result.Url)
	require.NoError(t, err)
	assert.Equal(t, "https", target.Scheme)
	assert.Equal(t, _confluenceHost, target.Host)
	assert.Equal(t, _confluenceContext+"/rest/oauth2/latest/authorize", target.Path)
	assert.Equal(t, url.Values{
		"client_id": {_confluenceClientID}, "redirect_uri": {_confluenceRedirect},
		"response_type": {"code"}, "state": {state}, "scope": {"READ"},
	}, target.Query())
}

func assertConfluenceTokenStored(t *testing.T, e confluenceTestEnv) {
	t.Helper()
	owner := e.db.pool(t, "owner")
	var account string
	var expires time.Time
	var access, nonce, refresh, refreshNonce []byte
	err := owner.QueryRow(t.Context(), `
SELECT account_native_id, expires_at, access_ciphertext, nonce, refresh_ciphertext, refresh_nonce
FROM adapter.user_token WHERE organization_id = $1 AND connection_id = $2 AND user_id = $3`,
		e.target.Organization, e.target.Connection, e.target.CheckAccess.UserId).
		Scan(&account, &expires, &access, &nonce, &refresh, &refreshNonce)
	require.NoError(t, err)
	assert.Equal(t, _confluenceAccount, account)
	assert.WithinDuration(t, time.Now().Add(time.Hour), expires, 15*time.Second)
	assert.NotContains(t, string(access), _confluenceUserToken)
	assert.NotContains(t, string(refresh), _confluenceRefreshToken)
	assert.Len(t, nonce, 12)
	assert.Len(t, refreshNonce, 12)
	assert.NotEqual(t, nonce, refreshNonce)
}

func expireConfluenceToken(t *testing.T, e confluenceTestEnv) {
	t.Helper()
	tag, err := e.db.pool(t, "owner").Exec(t.Context(), `
UPDATE adapter.user_token SET expires_at = now() - interval '1 second' WHERE connection_id = $1 AND user_id = $2`,
		e.target.Connection, e.target.CheckAccess.UserId)
	require.NoError(t, err)
	require.EqualValues(t, 1, tag.RowsAffected())
}

func TestContract_ConfluenceDCConcurrentRefresh(t *testing.T) {
	t.Parallel()
	e, f := newConfluenceTestEnv(t)
	replicas := []gitLabTestEnv{e.gitLabTestEnv, e.newReplica(t)}
	e.probe(t)
	linkConfluenceUser(t, e.gitLabTestEnv)
	expireConfluenceToken(t, e)
	f.refreshDelay.Store(true)
	in := *e.target.CheckAccess
	in.Items = in.Items[:1]
	body, err := json.Marshal(in)
	require.NoError(t, err)
	type response struct {
		status int
		body   []byte
		err    error
	}
	const calls = 10
	results := make([]response, calls)
	start := make(chan struct{})
	var workers sync.WaitGroup
	for i := range calls {
		target := replicas[i%len(replicas)].target
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
			target.BaseURL+"/v1/connections/"+target.Connection+"/check-access", bytes.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+target.ServiceKey)
		req.Header.Set("X-Craftpulse-Organization", target.Organization)
		req.Header.Set("X-Craftpulse-Contract-Version", adaptersdk.CurrentContractVersion)
		req.Header.Set("X-Correlation-Id", "confluence-refresh")
		workers.Go(func() {
			<-start
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				results[i].err = err
				return
			}
			defer func() { _ = resp.Body.Close() }()
			results[i].status = resp.StatusCode
			results[i].body, results[i].err = io.ReadAll(resp.Body)
		})
	}
	close(start)
	workers.Wait()
	for _, result := range results {
		require.NoError(t, result.err)
		require.Equal(t, http.StatusOK, result.status, string(result.body))
		var access adaptersdk.CheckAccessResult
		require.NoError(t, json.Unmarshal(result.body, &access))
		require.Len(t, access.Decisions, 1)
		assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, access.Decisions[0].Decision)
		assertNoConfluenceSecrets(t, string(result.body))
	}
	assert.EqualValues(t, 1, f.refreshCalls.Load())
	for _, replica := range replicas {
		assertNoConfluenceSecrets(t, replica.logs.String())
	}
	store := adaptersdk.NewStore(e.db.pool(t, "app"), adapterKeyring(t))
	token, err := store.UserToken(t.Context(), uuid.MustParse(e.target.Organization), uuid.MustParse(e.target.Connection), in.UserId)
	require.NoError(t, err)
	assert.Equal(t, _confluenceAccount, token.AccountNativeID)
	assert.Equal(t, _confluenceRotatedRefresh, token.Refresh)
	assert.Equal(t, _confluenceRotatedToken, token.Access)
}

func TestContract_ConfluenceDCRefreshRefused(t *testing.T) {
	t.Parallel()
	e, f := newConfluenceTestEnv(t)
	e.probe(t)
	linkConfluenceUser(t, e.gitLabTestEnv)
	expireConfluenceToken(t, e)
	f.refuseRefresh.Store(true)
	in := *e.target.CheckAccess
	access := confluenceAccess(t, e.gitLabTestEnv, in)
	require.Equal(t, adaptersdk.AccessDecisionDecisionUnknown, access.Decisions[0].Decision)
	require.Equal(t, new("token_expired"), access.Decisions[0].ReasonCode)
	assert.EqualValues(t, 1, f.refreshCalls.Load())

	access = confluenceAccess(t, e.gitLabTestEnv, in)
	assert.Equal(t, new("confluence_user_token_missing"), access.Decisions[0].ReasonCode)
	assert.EqualValues(t, 1, f.refreshCalls.Load())
	assertNoConfluenceSecrets(t, e.logs.String())
}
