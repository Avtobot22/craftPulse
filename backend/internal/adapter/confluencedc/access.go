package confluencedc

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_accessTimeout       = 2 * time.Second
	_accessWorkers       = 8
	_accessTimeoutReason = "confluence_access_deadline"
	_tokenExpired        = "token_expired"
)

func (a *Adapter) CheckAccess(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (adaptersdk.CheckAccessResult, error) {
	ctx, cancel := context.WithTimeout(ctx, _accessTimeout)
	defer cancel()

	s, reason := a.verifiedUser(ctx, call, in)
	decisions := make([]adaptersdk.AccessDecision, len(in.Items))
	if reason != "" {
		for i := range decisions {
			decisions[i] = accessDecision(adaptersdk.AccessDecisionDecisionUnknown, reason)
		}
	} else {
		var workers sync.WaitGroup
		count := min(_accessWorkers, len(in.Items))
		for worker := range count {
			workers.Go(func() {
				for i := worker; i < len(in.Items); i += count {
					decisions[i] = s.checkItem(ctx, in.Items[i])
				}
			})
		}
		workers.Wait()
	}
	return adaptersdk.CheckAccessResult{
		Mode: adaptersdk.CheckAccessResultModeUserToken, CheckedAt: time.Now().UTC(),
		MaxAgeSeconds: new(60), Decisions: decisions,
	}, nil
}

func (a *Adapter) verifiedUser(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (src source, reason string) {
	tok, err := call.UserToken(ctx, in.UserId)
	if err != nil {
		return source{}, accessFailure(ctx, err, "confluence_user_token_unavailable")
	}
	if !validAccount(tok.AccountNativeID) || (in.AccountNativeId != "" && tok.AccountNativeID != in.AccountNativeId) {
		return source{}, "confluence_user_unverified"
	}
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return source{}, accessFailure(ctx, err, "confluence_source_unverified")
	}
	if tok.ExpiresAt == nil {
		return source{}, "confluence_user_unverified"
	}
	if !time.Now().Before(*tok.ExpiresAt) {
		tok, err = a.refresh(ctx, call, in, binding)
		if err != nil {
			return source{}, accessFailure(ctx, err, "confluence_user_token_unavailable")
		}
	}
	if !validToken(tok.Access) || !validAccount(tok.AccountNativeID) || !validToken(tok.Refresh) ||
		(in.AccountNativeId != "" && tok.AccountNativeID != in.AccountNativeId) {
		return source{}, "confluence_user_unverified"
	}
	s := source{client: a.client, binding: binding, token: tok.Access, slots: a.accessSlots}
	actor, err := s.userIdentity(ctx)
	if err != nil {
		return source{}, accessFailure(ctx, err, "confluence_user_unverified")
	}
	if actor != tok.AccountNativeID {
		return source{}, "confluence_user_unverified"
	}
	if s.cloud() {
		s.binding.BaseURL = s.oauthBase()
	}
	return s, ""
}

func (a *Adapter) refresh(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput, binding adaptersdk.SourceBinding) (adaptersdk.UserToken, error) {
	client, clientErr := readOAuthClient(ctx, call)
	return call.RefreshUserToken(ctx, in.UserId, _accessTimeout, func(ctx context.Context, old adaptersdk.UserToken) (adaptersdk.UserToken, error) {
		if clientErr != nil || !validToken(old.Refresh) {
			return adaptersdk.UserToken{}, oauthFailure()
		}
		// Leave time to commit rotation or deletion after the HTTP request times out.
		deadline, _ := ctx.Deadline()
		ctx, cancel := context.WithDeadline(ctx, deadline.Add(-250*time.Millisecond))
		defer cancel()
		form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {old.Refresh}}
		return a.exchange(ctx, binding, client, form, old.Refresh)
	})
}

func (s source) checkItem(ctx context.Context, item adaptersdk.AccessItem) adaptersdk.AccessDecision {
	var err error
	switch {
	case item.ItemKind == adaptersdk.AccessItemItemKindArea && item.AreaKind != nil &&
		*item.AreaKind == adaptersdk.AccessItemAreaKindWikiSpace && item.ObjectKind == nil &&
		item.NativeNs == "" && _spaceKey.MatchString(item.NativeId):
		err = s.readSpace(ctx, item.NativeId)
	case item.ItemKind == adaptersdk.AccessItemItemKindObject && item.ObjectKind != nil &&
		*item.ObjectKind == adaptersdk.AccessItemObjectKindDocument && item.AreaKind == nil &&
		item.NativeNs == "" && _pageID.MatchString(item.NativeId):
		if s.cloud() {
			var p cloudPage
			err = s.get(ctx, "/api/v2/pages/"+item.NativeId, nil, &p)
			if err == nil && (p.ID != item.NativeId || p.Status != "current") {
				err = adaptersdk.InvalidResponseError("page identity not confirmed")
			}
			break
		}
		var p contentRef
		err = s.get(ctx, "/rest/api/content/"+item.NativeId, url.Values{"status": {"current"}}, &p)
		if err == nil && (p.ID != item.NativeId || p.Type != "page" || p.Status != "current") {
			err = adaptersdk.InvalidResponseError("Confluence page identity is not confirmed")
		}
	default:
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, "confluence_access_item_unsupported")
	}
	switch {
	case ctx.Err() != nil:
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, _accessTimeoutReason)
	case hidden(err):
		return accessDecision(adaptersdk.AccessDecisionDecisionDenied, "confluence_read_denied")
	case err != nil:
		return accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, "confluence_read_unverified"))
	default:
		return accessDecision(adaptersdk.AccessDecisionDecisionAllowed, "")
	}
}

func accessFailure(ctx context.Context, err error, fallback string) string {
	e, _ := errors.AsType[*adaptersdk.Error](err)
	switch {
	case ctx.Err() != nil || e != nil && e.Code == adaptersdk.AdapterErrorCodeTimeout:
		return _accessTimeoutReason
	case errors.Is(err, adaptersdk.ErrUserTokenExpired) || e != nil && e.SourceStatusCode() == http.StatusUnauthorized:
		return _tokenExpired
	case errors.Is(err, adaptersdk.ErrNoCredential):
		return "confluence_user_token_missing"
	default:
		return fallback
	}
}

func accessDecision(decision adaptersdk.AccessDecisionDecision, reason string) adaptersdk.AccessDecision {
	res := adaptersdk.AccessDecision{Decision: decision, CheckedAt: time.Now().UTC()}
	if reason != "" {
		res.ReasonCode = &reason
	}
	return res
}
