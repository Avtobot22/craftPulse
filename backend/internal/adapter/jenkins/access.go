package jenkins

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const _accessTimeout = 2 * time.Second

func (a *Adapter) CheckAccess(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (adaptersdk.CheckAccessResult, error) {
	ctx, cancel := context.WithTimeout(ctx, _accessTimeout)
	defer cancel()

	s, reason := a.accessSource(ctx, call, in)
	decisions := make([]adaptersdk.AccessDecision, len(in.Items))
	for i, item := range in.Items {
		if ctx.Err() != nil {
			reason = "jenkins_access_timeout"
		}
		if reason != "" {
			decisions[i] = decision(adaptersdk.AccessDecisionDecisionUnknown, reason)
			continue
		}
		decisions[i] = s.jobAccess(ctx, item)
		if ctx.Err() != nil {
			reason = "jenkins_access_timeout"
			decisions[i] = decision(adaptersdk.AccessDecisionDecisionUnknown, reason)
		}
	}
	return adaptersdk.CheckAccessResult{
		Mode: adaptersdk.CheckAccessResultModeUserToken, MaxAgeSeconds: new(60),
		CheckedAt: time.Now().UTC(), Decisions: decisions,
	}, nil
}

func (a *Adapter) accessSource(ctx context.Context, call adaptersdk.Call, in adaptersdk.CheckAccessInput) (src source, reason string) {
	s, err := a.bound(ctx, call)
	if err != nil {
		return source{}, "jenkins_source_unverified"
	}
	if s.auth.UserTokenEnabled != "true" {
		return source{}, "jenkins_access_mode_unconfirmed"
	}
	tok, err := call.UserToken(ctx, in.UserId)
	if err != nil {
		return source{}, "jenkins_user_token_unavailable"
	}
	if tok.ExpiresAt != nil && !time.Now().Before(*tok.ExpiresAt) {
		return source{}, "token_expired"
	}
	s.auth, err = parseCredentials(tok.Access)
	if err != nil {
		return source{}, "jenkins_user_token_unavailable"
	}
	var actor struct {
		Name          string `json:"name"`
		Authenticated bool   `json:"authenticated"`
		Anonymous     bool   `json:"anonymous"`
	}
	_, err = s.get(ctx, "user_identity", "/whoAmI/api/json", "name,authenticated,anonymous", &actor)
	if err != nil || !actor.Authenticated || actor.Anonymous || actor.Name != s.auth.Login ||
		in.AccountNativeId != "" && actor.Name != in.AccountNativeId ||
		tok.AccountNativeID != "" && actor.Name != tok.AccountNativeID {
		return source{}, "jenkins_account_unverified"
	}
	return s, ""
}

func (s source) jobAccess(ctx context.Context, item adaptersdk.AccessItem) adaptersdk.AccessDecision {
	scope := adaptersdk.ScopeRef{Kind: adaptersdk.ScopeRefKindCiProject, NativeScopeId: item.NativeId}
	if item.ItemKind != adaptersdk.AccessItemItemKindArea || item.AreaKind == nil ||
		*item.AreaKind != adaptersdk.AccessItemAreaKindCiProject || item.ObjectKind != nil ||
		item.NativeNs != "" || !validScope(scope) {
		return decision(adaptersdk.AccessDecisionDecisionUnknown, "jenkins_access_item_unsupported")
	}
	var job struct {
		FullName string `json:"fullName"` //nolint:tagliatelle // Jenkins API field.
	}
	_, err := s.get(ctx, "job_access", jobPath(item.NativeId)+"/api/json", "fullName", &job)
	switch {
	case hasCode(err, adaptersdk.AdapterErrorCodePermissionMissing), hasCode(err, adaptersdk.AdapterErrorCodeNotFound):
		return decision(adaptersdk.AccessDecisionDecisionDenied, "jenkins_job_read_denied")
	case err != nil || job.FullName != item.NativeId:
		return decision(adaptersdk.AccessDecisionDecisionUnknown, "jenkins_job_unverified")
	default:
		return decision(adaptersdk.AccessDecisionDecisionAllowed, "")
	}
}

func decision(value adaptersdk.AccessDecisionDecision, reason string) adaptersdk.AccessDecision {
	d := adaptersdk.AccessDecision{Decision: value, CheckedAt: time.Now().UTC()}
	if reason != "" {
		d.ReasonCode = &reason
	}
	return d
}
