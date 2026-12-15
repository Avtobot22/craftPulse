package jiracloud

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sync"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_accessTimeout = adaptersdk.AccessTimeout
	_accessWorkers = 8
	_accessMaxAge  = 60

	_revocationUnverified = "jira_access_revocation_unverified"
	_accessTimeoutReason  = "jira_access_timeout"
)

var _cloudID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type accessConnection struct {
	organization [16]byte
	connection   [16]byte
}

type accessGate struct {
	slots chan struct{}
	calls int
}

func (a *Adapter) acquireAccessGate(call adaptersdk.Call) (gate *accessGate, release func()) {
	key := accessConnection{organization: call.Organization, connection: call.Connection}
	a.accessMu.Lock()
	gate = a.accessGates[key]
	if gate == nil {
		gate = &accessGate{slots: make(chan struct{}, _accessWorkers)}
		a.accessGates[key] = gate
	}
	gate.calls++
	a.accessMu.Unlock()
	return gate, func() {
		a.accessMu.Lock()
		defer a.accessMu.Unlock()
		gate.calls--
		if gate.calls == 0 {
			delete(a.accessGates, key)
		}
	}
}

func (a *Adapter) CheckAccess(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (adaptersdk.CheckAccessResult, error) {
	ctx, cancel := context.WithTimeout(ctx, _accessTimeout)
	defer cancel()

	out := adaptersdk.CheckAccessResult{
		Mode: adaptersdk.CheckAccessResultModeUserToken, Decisions: make([]adaptersdk.AccessDecision, len(in.Items)),
	}
	gate, release := a.acquireAccessGate(call)
	defer release()
	user, reason := a.accessUser(ctx, call, gate, in)
	if reason == "" {
		if user.boundAccount == "" {
			// Legacy credentials have no identity from the OAuth callback.
			reason = user.confirmAccount(ctx, in.AccountNativeId)
			if reason == "" {
				user.checkItems(ctx, in.Items, out.Decisions)
			}
		} else {
			// Both calls use this user's token. Wait for fresh identity confirmation
			// before releasing any object decisions, even if the rights check finished first.
			var work sync.WaitGroup
			work.Go(func() { reason = user.confirmAccount(ctx, user.boundAccount) })
			user.checkItems(ctx, in.Items, out.Decisions)
			work.Wait()
		}
	}
	if reason != "" {
		for i := range out.Decisions {
			out.Decisions[i] = accessDecision(adaptersdk.AccessDecisionDecisionUnknown, reason)
		}
	}

	maxAge := _accessMaxAge
	for _, decision := range out.Decisions {
		if decision.Decision == adaptersdk.AccessDecisionDecisionUnknown {
			maxAge = 0
			break
		}
	}
	out.MaxAgeSeconds, out.CheckedAt = &maxAge, time.Now().UTC()
	return out, nil
}

type accessUser struct {
	boundAccount string
	client       *adaptersdk.SourceClient
	gate         *accessGate
	base         string
	token        string
}

func (u accessUser) checkItems(ctx context.Context, items []adaptersdk.AccessItem, decisions []adaptersdk.AccessDecision) {
	if ids, ok := taskBatchIDs(items); ok {
		u.checkTaskBatch(ctx, ids, decisions)
		return
	}
	var workers sync.WaitGroup
	count := min(_accessWorkers, len(items))
	for worker := range count {
		workers.Go(func() {
			for i := worker; i < len(items); i += count {
				decisions[i] = u.check(ctx, items[i])
			}
		})
	}
	workers.Wait()
}

func (a *Adapter) accessUser(ctx context.Context, call adaptersdk.Call, gate *accessGate, in adaptersdk.CheckAccessInput) (user accessUser, reason string) {
	token, err := call.UserToken(ctx, in.UserId)
	if err == nil && token.Refresh != "" && token.ExpiresAt != nil && !time.Now().Before(*token.ExpiresAt) {
		client, clientErr := jiraOAuthClient(ctx, call)
		if clientErr != nil {
			return accessUser{}, "jira_oauth_client_unavailable"
		}
		token, err = call.RefreshUserToken(ctx, in.UserId, adaptersdk.SourceTimeout, func(work context.Context, previous adaptersdk.UserToken) (adaptersdk.UserToken, error) {
			return a.client.ExchangeAtlassianToken(work, url.Values{"client_id": {client.ID}, "client_secret": {client.Secret}, "grant_type": {"refresh_token"}, "refresh_token": {previous.Refresh}})
		})
	}
	switch {
	case errors.Is(err, adaptersdk.ErrUserTokenExpired):
		return accessUser{}, "token_expired"
	case errors.Is(err, adaptersdk.ErrNoCredential):
		return accessUser{}, "jira_user_token_missing"
	case err != nil:
		return accessUser{}, accessFailure(ctx, err, "jira_user_token_unavailable")
	case token.Access == "":
		return accessUser{}, "jira_user_token_missing"
	case token.ExpiresAt != nil && !time.Now().Before(*token.ExpiresAt):
		return accessUser{}, "token_expired"
	}
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return accessUser{}, accessFailure(ctx, err, "jira_source_unverified")
	}
	if !_cloudID.MatchString(binding.InstanceKey) || binding.Edition != "cloud" {
		return accessUser{}, "jira_cloud_id_unverified"
	}
	if token.AccountNativeID != "" && in.AccountNativeId != "" && token.AccountNativeID != in.AccountNativeId {
		return accessUser{}, "jira_account_unverified"
	}
	return accessUser{client: a.client, gate: gate, base: _oauthGateway + binding.InstanceKey, token: token.Access, boundAccount: token.AccountNativeID}, ""
}

func (u accessUser) confirmAccount(ctx context.Context, expected string) string {
	var actor jiraAccount
	if err := u.get(ctx, "access_account", _api+"myself", &actor); err != nil {
		return accessFailure(ctx, err, "jira_account_unverified")
	}
	if !actor.Active || actor.AccountID == "" || expected != "" && actor.AccountID != expected {
		return "jira_account_unverified"
	}
	return ""
}

func (u accessUser) check(ctx context.Context, item adaptersdk.AccessItem) adaptersdk.AccessDecision {
	path, valid := accessPath(item)
	if !valid {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, "jira_access_item_unsupported")
	}
	// Run both independent reads inside the same access deadline and connection gate.
	var corroborated adaptersdk.AccessDecision
	var checks sync.WaitGroup
	checks.Go(func() {
		switch {
		case item.ItemKind == adaptersdk.AccessItemItemKindArea:
			corroborated = u.projectPermission(ctx, item.NativeId)
		case item.ObjectKind != nil && *item.ObjectKind == adaptersdk.AccessItemObjectKindTask:
			corroborated = u.issueVisibility(ctx, item.NativeId)
		default:
			// A board also depends on the visibility of its saved filter.
			corroborated = accessDecision(adaptersdk.AccessDecisionDecisionUnknown, _revocationUnverified)
		}
	})
	var obj struct {
		ID json.Number `json:"id"`
	}
	err := u.get(ctx, "access_read", path, &obj)
	checks.Wait()
	if ctx.Err() != nil {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, _accessTimeoutReason)
	}
	if hidden(err) {
		return visibilityDecision(false)
	}
	if err != nil || string(obj.ID) != item.NativeId {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, "jira_read_unverified"))
	}
	return corroborated
}

func (u accessUser) projectPermission(ctx context.Context, id string) adaptersdk.AccessDecision {
	var reply struct {
		Permissions map[string]struct {
			Key  string `json:"key"`
			Have *bool  `json:"havePermission"`
		} `json:"permissions"`
	}
	path := _api + "mypermissions?permissions=BROWSE_PROJECTS&projectId=" + id
	err := u.get(ctx, "access_project_permission", path, &reply)
	perm := reply.Permissions["BROWSE_PROJECTS"]
	if err != nil || perm.Key != "BROWSE_PROJECTS" || perm.Have == nil {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, _revocationUnverified))
	}
	return visibilityDecision(*perm.Have)
}

func (u accessUser) issueVisibility(ctx context.Context, id string) adaptersdk.AccessDecision {
	// Enhanced search applies both project and issue-level security. Reconcile this
	// specific issue so a recent change is included in the search.
	query := url.Values{"jql": {"id = " + id}, "fields": {"id"}, "maxResults": {"1"}, "reconcileIssues": {id}}
	var reply accessIssues
	err := u.get(ctx, "access_issue_visibility", _api+"search/jql?"+query.Encode(), &reply)
	if err != nil || reply.Issues == nil || reply.IsLast == nil || !*reply.IsLast || reply.NextPage != "" {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, _revocationUnverified))
	}
	if len(reply.Issues) == 0 {
		return visibilityDecision(false)
	}
	if len(reply.Issues) != 1 || reply.Issues[0].ID != id {
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, _revocationUnverified)
	}
	return visibilityDecision(true)
}

func visibilityDecision(visible bool) adaptersdk.AccessDecision {
	if !visible {
		return accessDecision(adaptersdk.AccessDecisionDecisionDenied, "jira_read_denied")
	}
	return adaptersdk.AccessDecision{Decision: adaptersdk.AccessDecisionDecisionAllowed, CheckedAt: time.Now().UTC()}
}

func accessPath(item adaptersdk.AccessItem) (string, bool) {
	if _, ok := numericID(item.NativeId); !ok || item.NativeNs != "" {
		return "", false
	}
	switch item.ItemKind {
	case adaptersdk.AccessItemItemKindArea:
		if item.AreaKind != nil && *item.AreaKind == adaptersdk.AccessItemAreaKindTrackerProject && item.ObjectKind == nil {
			return _api + "project/" + item.NativeId, true
		}
	case adaptersdk.AccessItemItemKindObject:
		if item.ObjectKind != nil && *item.ObjectKind == adaptersdk.AccessItemObjectKindSprintBoard && item.AreaKind == nil {
			return "/rest/agile/1.0/board/" + item.NativeId, true
		}
		if item.ObjectKind != nil && *item.ObjectKind == adaptersdk.AccessItemObjectKindTask && item.AreaKind == nil {
			return _api + "issue/" + item.NativeId + "?fields=id", true
		}
	}
	return "", false
}

func (u accessUser) get(ctx context.Context, operation, path string, out any) error {
	return u.request(ctx, http.MethodGet, operation, path, nil, out)
}

func (u accessUser) request(ctx context.Context, method, operation, path string, body []byte, out any) error {
	select {
	case u.gate.slots <- struct{}{}:
		defer func() { <-u.gate.slots }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, u.base+path, bytes.NewReader(body))
	if err != nil {
		return invalidRequest("cannot construct Jira access request")
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+u.token)
	resp, err := doRequest(ctx, u.client, operation, req) //nolint:bodyclose // DecodeJSON closes the body
	if err != nil {
		return err
	}
	return adaptersdk.DecodeJSON(resp, out)
}

func accessFailure(ctx context.Context, err error, fallback string) string {
	if ctx.Err() != nil || hasCode(err, adaptersdk.AdapterErrorCodeTimeout) {
		return _accessTimeoutReason
	}
	if e, ok := errors.AsType[*adaptersdk.Error](err); ok && e.SourceStatusCode() == http.StatusUnauthorized {
		return "token_expired"
	}
	return fallback
}

func accessDecision(state adaptersdk.AccessDecisionDecision, reason string) adaptersdk.AccessDecision {
	return adaptersdk.AccessDecision{Decision: state, ReasonCode: &reason, CheckedAt: time.Now().UTC()}
}
