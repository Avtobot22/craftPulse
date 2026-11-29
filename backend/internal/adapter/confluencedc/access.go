package confluencedc

import (
	"context"
	"net/url"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func (a *Adapter) CheckAccess(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (adaptersdk.CheckAccessResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	s, verified := a.verifiedUser(ctx, call, in)
	out := adaptersdk.CheckAccessResult{
		Mode: adaptersdk.CheckAccessResultModeUserToken, CheckedAt: time.Now().UTC(),
		MaxAgeSeconds: new(60), Decisions: make([]adaptersdk.AccessDecision, 0, len(in.Items)),
	}
	for _, item := range in.Items {
		outcome := adaptersdk.AccessDecisionDecisionUnknown
		var reason *string
		switch {
		case !verified:
			reason = new("confluence_user_unverified")
		case ctx.Err() != nil:
			reason = new("confluence_access_deadline")
		default:
			outcome, reason = s.checkItem(ctx, item)
		}
		out.Decisions = append(out.Decisions, adaptersdk.AccessDecision{Decision: outcome, CheckedAt: out.CheckedAt, ReasonCode: reason})
	}
	return out, nil
}

func (a *Adapter) verifiedUser(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (source, bool) {
	token, err := call.UserToken(ctx, in.UserId)
	if err != nil || !validToken(token.Access) || token.ExpiresAt != nil && !time.Now().Before(*token.ExpiresAt) {
		return source{}, false
	}
	binding, _, err := call.BoundSource(ctx)
	if err != nil {
		return source{}, false
	}
	s := source{client: a.client, binding: binding, token: token.Access}
	var user account
	if err := s.get(ctx, "/rest/api/user/current", nil, &user); err != nil || user.Key == "" ||
		in.AccountNativeId != "" && user.Key != in.AccountNativeId ||
		token.AccountNativeID != "" && user.Key != token.AccountNativeID {
		return source{}, false
	}
	return s, true
}

func (s source) checkItem(ctx context.Context, item adaptersdk.AccessItem) (decision adaptersdk.AccessDecisionDecision, reason *string) {
	var err error
	switch {
	case item.ItemKind == adaptersdk.AccessItemItemKindArea && item.AreaKind != nil &&
		*item.AreaKind == adaptersdk.AccessItemAreaKindWikiSpace && item.ObjectKind == nil &&
		item.NativeNs == "" && _spaceKey.MatchString(item.NativeId):
		err = s.readSpace(ctx, item.NativeId)
	case item.ItemKind == adaptersdk.AccessItemItemKindObject && item.ObjectKind != nil &&
		*item.ObjectKind == adaptersdk.AccessItemObjectKindDocument && item.NativeNs == "" && _pageID.MatchString(item.NativeId):
		var p contentRef
		err = s.get(ctx, "/rest/api/content/"+item.NativeId, url.Values{"status": {"current"}}, &p)
		if err == nil && (p.ID != item.NativeId || p.Type != "page" || p.Status != "current") {
			err = adaptersdk.InvalidResponseError("Confluence page identity is not confirmed")
		}
	default:
		return adaptersdk.AccessDecisionDecisionUnknown, new("confluence_access_item_unsupported")
	}
	switch {
	case hidden(err):
		return adaptersdk.AccessDecisionDecisionDenied, new("confluence_read_denied")
	case err != nil:
		return adaptersdk.AccessDecisionDecisionUnknown, new("confluence_read_unverified")
	default:
		return adaptersdk.AccessDecisionDecisionAllowed, nil
	}
}
