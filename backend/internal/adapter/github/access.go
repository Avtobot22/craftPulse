package github

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func (a *Adapter) CheckAccess(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (adaptersdk.CheckAccessResult, error) {
	out := adaptersdk.CheckAccessResult{Mode: adaptersdk.CheckAccessResultModeServiceAccount, Decisions: make([]adaptersdk.AccessDecision, len(in.Items)), MaxAgeSeconds: new(60)}
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.AccessTimeout)
	defer cancel()
	s, err := a.bound(ctx, call)
	if err != nil {
		return out, err
	}
	var actor account
	accountID, ok := numeric(in.AccountNativeId)
	if ok {
		err = s.get(ctx, "access_account", "/user/"+id(accountID), &actor)
	}
	for i, item := range in.Items {
		decision, reason := adaptersdk.AccessDecisionDecisionUnknown, "github_account_unverified"
		if ok && err == nil && actor.ID == accountID && actor.Type == "User" && validAccountLogin(actor.Login) {
			decision, reason = s.repositoryAccess(ctx, actor, item)
		}
		if decision == adaptersdk.AccessDecisionDecisionUnknown {
			out.MaxAgeSeconds = new(0)
		}
		out.Decisions[i] = adaptersdk.AccessDecision{Decision: decision, ReasonCode: optional(reason), CheckedAt: time.Now().UTC()}
	}
	out.CheckedAt = time.Now().UTC()
	return out, nil
}

func validAccountLogin(login string) bool {
	return login != "" && login != "." && login != ".." && !strings.ContainsAny(login, "/\\?# \t\r\n")
}

func (s source) repositoryAccess(ctx context.Context, actor account, item adaptersdk.AccessItem) (decision adaptersdk.AccessDecisionDecision, reason string) {
	repoID, ok := numeric(item.NativeId)
	if !ok || item.NativeNs != "" || item.ItemKind != adaptersdk.AccessItemItemKindArea || item.AreaKind == nil || *item.AreaKind != adaptersdk.AccessItemAreaKindRepository || item.ObjectKind != nil {
		return adaptersdk.AccessDecisionDecisionUnknown, "github_access_item_unsupported"
	}
	// The numeric repository route remains bound to the collected repository after renames or transfers.
	path := "/repositories/" + id(repoID) + "/collaborators/" + url.PathEscape(actor.Login)
	// Public repositories can report permission=read even for a removed collaborator.
	resp, err := s.request(ctx, "access_collaborator", path)
	if err != nil {
		if hasCode(err, adaptersdk.AdapterErrorCodeNotFound) {
			return adaptersdk.AccessDecisionDecisionDenied, "github_collaborator_missing"
		}
		return adaptersdk.AccessDecisionDecisionUnknown, "github_membership_unverified"
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		return adaptersdk.AccessDecisionDecisionUnknown, "github_membership_unverified"
	}
	var reply collaboratorPermission
	if err := s.get(ctx, "access_permission", path+"/permission", &reply); err != nil || reply.User.ID != actor.ID || !strings.EqualFold(reply.User.Login, actor.Login) {
		return adaptersdk.AccessDecisionDecisionUnknown, "github_permission_unverified"
	}
	switch reply.Permission {
	case "read", "triage", "write", "maintain", "admin":
		return adaptersdk.AccessDecisionDecisionAllowed, ""
	case "none":
		return adaptersdk.AccessDecisionDecisionDenied, "github_read_denied"
	default:
		return adaptersdk.AccessDecisionDecisionUnknown, "github_permission_unverified"
	}
}
