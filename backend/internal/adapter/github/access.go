package github

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"sync"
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
	// Only the core can grant a project role. An empty source account asks
	// for public visibility alone, never for a collaborator check.
	accountID, linked := numeric(in.AccountNativeId)
	// Public data must not depend on a profile lookup. Resolve an identity
	// at most once, only when a non-public repository requires it.
	resolve := sync.OnceValues(func() (account, error) {
		var actor account
		lookupErr := accessRead(ctx, func(ctx context.Context) error {
			actor = account{}
			return s.get(ctx, "access_account", "/user/"+id(accountID), &actor)
		})
		return actor, lookupErr
	})
	for i, item := range in.Items {
		decision, reason := adaptersdk.AccessDecisionDecisionUnknown, "github_account_unverified"
		if in.UserId != [16]byte{} && (linked || in.AccountNativeId == "") {
			repoID, visibility, failure := s.accessRepository(ctx, item)
			switch {
			case failure != "":
				reason = failure
			case ctx.Err() != nil:
				reason = "github_repository_unverified"
			case visibility == "public":
				decision, reason = adaptersdk.AccessDecisionDecisionAllowed, "github_public_repository"
			case !linked:
				decision, reason = adaptersdk.AccessDecisionDecisionDenied, "github_account_required"
			default:
				actor, lookupErr := resolve()
				if lookupErr == nil && actor.ID == accountID && actor.Type == "User" && validAccountLogin(actor.Login) {
					decision, reason = s.collaboratorAccess(ctx, actor, repoID)
				}
			}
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

func (s source) accessRepository(ctx context.Context, item adaptersdk.AccessItem) (repositoryID int64, visibility, failure string) {
	repoID, ok := numeric(item.NativeId)
	if !ok || item.NativeNs != "" || item.ItemKind != adaptersdk.AccessItemItemKindArea || item.AreaKind == nil || *item.AreaKind != adaptersdk.AccessItemAreaKindRepository || item.ObjectKind != nil {
		return 0, "", "github_access_item_unsupported"
	}
	// Require positive evidence from GitHub. Missing fields, a 403 and a
	// cached snapshot do not establish that the repository is public.
	type metadata struct {
		repository
		Private *bool `json:"private"`
	}
	var r metadata
	err := accessRead(ctx, func(ctx context.Context) error {
		r = metadata{}
		return s.get(ctx, "access_repository", "/repositories/"+id(repoID), &r)
	})
	if err != nil || r.ID != repoID || !r.validIdentity() {
		return 0, "", "github_repository_unverified"
	}
	switch r.Visibility {
	case "public":
		if r.Private != nil && !*r.Private {
			return repoID, r.Visibility, ""
		}
	case "private", "internal":
		return repoID, r.Visibility, ""
	}
	return 0, "", "github_visibility_unverified"
}

func (s source) collaboratorAccess(ctx context.Context, actor account, repoID int64) (decision adaptersdk.AccessDecisionDecision, reason string) {
	// The numeric repository route remains bound to the collected repository after renames or transfers.
	path := "/repositories/" + id(repoID) + "/collaborators/" + url.PathEscape(actor.Login)
	// Require both responses for the same login, even when one finishes early.
	var reply collaboratorPermission
	var permissionErr error
	var checks sync.WaitGroup
	checks.Go(func() {
		permissionErr = accessRead(ctx, func(ctx context.Context) error {
			reply = collaboratorPermission{}
			return s.get(ctx, "access_permission", path+"/permission", &reply)
		})
	})
	err := accessRead(ctx, func(ctx context.Context) error {
		resp, err := s.request(ctx, "access_collaborator", path)
		if err != nil {
			return err
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			return adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidResponse, "unexpected membership status")
		}
		return nil
	})
	checks.Wait()
	if err != nil {
		if hasCode(err, adaptersdk.AdapterErrorCodeNotFound) {
			return adaptersdk.AccessDecisionDecisionDenied, "github_collaborator_missing"
		}
		return adaptersdk.AccessDecisionDecisionUnknown, "github_membership_unverified"
	}
	if permissionErr != nil || ctx.Err() != nil || reply.User.ID != actor.ID || !strings.EqualFold(reply.User.Login, actor.Login) {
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

// A stalled GET must not consume the whole shared check. Retry only a timeout
// inside the original deadline, never a provider response such as 403 or 429.
func accessRead(ctx context.Context, get func(context.Context) error) error {
	first, cancel := context.WithTimeout(ctx, adaptersdk.AccessTimeout/2)
	defer cancel()
	err := get(first)
	if hasCode(err, adaptersdk.AdapterErrorCodeTimeout) && ctx.Err() == nil {
		return get(ctx)
	}
	return err
}
