package app

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	httpctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/http"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/cookie"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/oidc"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

type accountInbox map[string]string

func (box accountInbox) SendCode(_ context.Context, address, code string) error {
	box[address] = code
	return nil
}

type accountJourney struct {
	*loginEnv
	t     *testing.T
	inbox accountInbox
}

func newAccountJourney(t *testing.T) *accountJourney {
	t.Helper()
	return accountJourneyWithLocalRegistration(t, false)
}

func accountJourneyWithLocalRegistration(t *testing.T, enabled bool) *accountJourney {
	t.Helper()
	env := newLoginEnv(t)
	inbox := accountInbox{}
	modules := env.modules(t)
	modules.accountSender = inbox
	modules.localRegistration = enabled
	reg := prometheus.NewRegistry()
	api := newAPI(env.app, env.keyring, oidc.New(env.idp.srv.Client()), env.clock, _site, reg, modules)
	env.router = httpctrl.NewRouter(zerolog.New(env.logs), reg, health.Probes{}, api)
	return &accountJourney{loginEnv: env, t: t, inbox: inbox}
}

func (j *accountJourney) post(b *browser, path string, body map[string]string, status int) *httptest.ResponseRecorder {
	j.t.Helper()
	data, err := json.Marshal(body)
	require.NoError(j.t, err)
	headers := http.Header{"Origin": {_site}, "Content-Type": {"application/json"}}
	r := j.send(j.t, b, http.MethodPost, "/api/v1/"+path, headers, bytes.NewReader(data))
	require.Equal(j.t, status, r.Code, "POST %s: %s", path, r.Body.String())
	return r
}

func (j *accountJourney) code(b *browser, email, purpose string) (challenge, code string) {
	j.t.Helper()
	r := j.post(b, "session/email/code", map[string]string{"email": email, "purpose": purpose}, http.StatusAccepted)
	var result struct{ Challenge string }
	require.NoError(j.t, json.Unmarshal(r.Body.Bytes(), &result))
	require.Len(j.t, result.Challenge, 43)
	code = j.inbox[strings.ToLower(email)]
	require.Regexp(j.t, "^[0-9]{8}$", code)
	require.NotContains(j.t, r.Body.String(), code)
	j.secrets = append(j.secrets, code, result.Challenge)
	return result.Challenge, code
}

func (j *accountJourney) verify(b *browser, challenge, code, password string, status int) {
	j.t.Helper()
	j.post(b, "session/email/verify", map[string]string{"challenge": challenge, "code": code, "password": password}, status)
}

func (j *accountJourney) emailLogin(b *browser, email, password string, status int) {
	j.t.Helper()
	j.post(b, "session/email/login", map[string]string{"email": email, "password": password}, status)
}

func (j *accountJourney) choices(b *browser, slugs ...string) {
	j.t.Helper()
	r := j.do(j.t, b, http.MethodGet, "/api/v1/session/account/organizations", nil)
	require.Equal(j.t, http.StatusOK, r.Code)
	var result struct {
		EmailVerified bool `json:"email_verified"`
		Organizations []struct{ Slug, Name string }
	}
	require.NoError(j.t, json.Unmarshal(r.Body.Bytes(), &result))
	require.True(j.t, result.EmailVerified)
	require.NotNil(j.t, result.Organizations)
	got := make([]string, 0, len(result.Organizations))
	for _, org := range result.Organizations {
		require.NotEmpty(j.t, org.Name)
		got = append(got, org.Slug)
	}
	require.ElementsMatch(j.t, slugs, got)
}

func (j *accountJourney) member(b *browser, slug, role string) currentUser {
	j.t.Helper()
	r, user := j.me(j.t, b)
	require.Equal(j.t, http.StatusOK, r.Code)
	require.Equal(j.t, slug, user.Organization.Slug)
	require.Len(j.t, user.Roles, 1)
	require.Equal(j.t, role, user.Roles[0].Role)
	return user
}

func TestAccountJourneyMembershipsAndReset(t *testing.T) {
	const (
		ownerEmail    = "Owner@example.test"
		memberEmail   = "member@example.test"
		password      = "correct test passphrase"
		replacement   = "new verified passphrase"
		organizations = "session/account/organizations"
		selectOrg     = "session/account/select"
		enroll        = "session/account/enrollments"
	)
	j := newAccountJourney(t)
	owner, colleague := newBrowser(), newBrowser()
	options := j.do(t, owner, http.MethodGet, "/api/v1/session/account/options", nil)
	require.Equal(t, http.StatusOK, options.Code)
	require.JSONEq(t, `{"email":true,"github":false,"local_registration":false}`, options.Body.String())

	challenge, code := j.code(owner, ownerEmail, "register")
	j.post(owner, "session/email/code", map[string]string{"email": ownerEmail, "purpose": "register"}, http.StatusTooManyRequests)
	wrongCode := "00000000"
	if wrongCode == code {
		wrongCode = "11111111"
	}
	j.verify(owner, challenge, wrongCode, password, http.StatusUnauthorized)
	j.emailLogin(newBrowser(), ownerEmail, password, http.StatusUnauthorized)
	j.verify(owner, challenge, code, password, http.StatusNoContent)
	j.verify(newBrowser(), challenge, code, password, http.StatusUnauthorized)
	j.choices(owner)
	j.post(owner, selectOrg, map[string]string{"slug": "demo"}, http.StatusForbidden)

	// A second submission with the grant that created this membership must fail.
	originalGrant := newBrowser()
	originalGrant.cookies[cookie.Account] = owner.cookies[cookie.Account]
	j.post(owner, organizations, map[string]string{"slug": "journey-one", "organization_name": "Journey One", "display_name": "Owner One"}, http.StatusCreated)
	first := j.member(owner, "journey-one", "administrator")
	require.Empty(t, owner.cookies[cookie.Account])
	j.post(originalGrant, selectOrg, map[string]string{"slug": "journey-one"}, http.StatusUnauthorized)

	otherOrgSession := newBrowser()
	j.emailLogin(otherOrgSession, strings.ToLower(ownerEmail), password, http.StatusNoContent)
	j.choices(otherOrgSession, "journey-one")
	j.post(otherOrgSession, organizations, map[string]string{"slug": "journey-two", "organization_name": "Journey Two", "display_name": "Owner Two"}, http.StatusCreated)
	j.member(otherOrgSession, "journey-two", "administrator")

	issued := j.post(owner, "member-invitations", map[string]string{"username": "teammate", "role": "developer"}, http.StatusCreated)
	var invitation struct{ Token string }
	require.NoError(t, json.Unmarshal(issued.Body.Bytes(), &invitation))
	require.NotEmpty(t, invitation.Token)
	challenge, code = j.code(colleague, memberEmail, "register")
	j.verify(colleague, challenge, code, password, http.StatusNoContent)
	j.choices(colleague)
	join := map[string]string{"slug": "journey-one", "username": "someone-else", "display_name": "Colleague", "token": invitation.Token}
	j.post(colleague, enroll, join, http.StatusUnauthorized)
	join["username"] = "teammate"
	j.post(colleague, enroll, join, http.StatusCreated)
	member := j.member(colleague, "journey-one", "developer")
	require.NotEqual(t, first.User.ID, member.User.ID)
	// The organization page exchanges the password for a tenant session, without a personal account grant.
	scoped := newBrowser()
	scopedLogin := map[string]string{"email": memberEmail, "password": password, "slug": "journey-two"}
	j.post(scoped, "session/email/login", scopedLogin, http.StatusForbidden)
	require.Empty(t, scoped.cookies[cookie.Account])
	require.Empty(t, scoped.cookies[cookie.Session])
	scopedLogin["slug"] = "journey-one"
	j.post(scoped, "session/email/login", scopedLogin, http.StatusNoContent)
	require.Equal(t, member.User.ID, j.member(scoped, "journey-one", "developer").User.ID)
	require.Empty(t, scoped.cookies[cookie.Account])
	j.post(scoped, organizations, map[string]string{"slug": "outside-tenant", "organization_name": "Another", "display_name": "User"}, http.StatusUnauthorized)
	memberGrant := newBrowser()
	j.emailLogin(memberGrant, memberEmail, password, http.StatusNoContent)
	j.choices(memberGrant, "journey-one")
	j.post(memberGrant, selectOrg, map[string]string{"slug": "journey-two"}, http.StatusForbidden)
	j.post(memberGrant, enroll, join, http.StatusConflict)

	// A consumed invitation cannot introduce another verified account.
	third := newBrowser()
	challenge, code = j.code(third, "third@example.test", "register")
	j.verify(third, challenge, code, password, http.StatusNoContent)
	j.post(third, enroll, join, http.StatusUnauthorized)
	j.choices(third)

	pending := newBrowser()
	j.emailLogin(pending, ownerEmail, password, http.StatusNoContent)
	j.choices(pending, "journey-one", "journey-two")
	j.clock.Advance(61 * time.Second)
	reset := newBrowser()
	challenge, code = j.code(reset, ownerEmail, "reset")
	j.verify(reset, challenge, code, replacement, http.StatusNoContent)
	j.verify(newBrowser(), challenge, code, replacement, http.StatusUnauthorized)
	for _, old := range []*browser{owner, otherOrgSession} {
		r, _ := j.me(t, old)
		require.Equal(t, http.StatusUnauthorized, r.Code)
	}
	j.post(pending, selectOrg, map[string]string{"slug": "journey-one"}, http.StatusUnauthorized)
	j.emailLogin(newBrowser(), ownerEmail, password, http.StatusUnauthorized)
	renewed := newBrowser()
	j.emailLogin(renewed, ownerEmail, replacement, http.StatusNoContent)
	j.choices(renewed, "journey-one", "journey-two")
	j.post(renewed, selectOrg, map[string]string{"slug": "journey-one"}, http.StatusNoContent)
	require.Equal(t, first.User.ID, j.member(renewed, "journey-one", "administrator").User.ID)
	require.Equal(t, member.User.ID, j.member(colleague, "journey-one", "developer").User.ID)
	j.choices(memberGrant, "journey-one")
}

func TestAccountJourneyLinkExistingGitLabMember(t *testing.T) {
	const email, password = "legacy@example.test", "legacy verified password"
	j := newAccountJourney(t)
	first := j.admin(t, "demo")
	existing := j.member(first, "demo", "administrator")
	second := j.admin(t, "other")
	j.post(newBrowser(), "session/email/code", map[string]string{"email": email, "purpose": "link"}, http.StatusUnauthorized)
	challenge, code := j.code(first, email, "link")
	j.verify(second, challenge, code, password, http.StatusUnauthorized)
	j.verify(first, challenge, code, password, http.StatusNoContent)
	j.verify(first, challenge, code, password, http.StatusUnauthorized)
	require.Equal(t, existing.User.ID, j.member(first, "demo", "administrator").User.ID)

	b := newBrowser()
	j.emailLogin(b, email, password, http.StatusNoContent)
	j.choices(b, "demo")
	j.post(b, "session/account/select", map[string]string{"slug": "other"}, http.StatusForbidden)
	j.post(b, "session/account/select", map[string]string{"slug": "demo"}, http.StatusNoContent)
	require.Equal(t, existing.User.ID, j.member(b, "demo", "administrator").User.ID)
}

func TestAccountJourneyCodeAndGrantExpiry(t *testing.T) {
	const email, password = "resend@example.test", "resend verified password"
	j := newAccountJourney(t)
	b := newBrowser()
	first, code := j.code(b, email, "register")
	j.clock.Advance(time.Minute)
	next, nextCode := j.code(b, email, "register")
	require.NotEqual(t, first, next)
	j.verify(b, first, code, password, http.StatusUnauthorized)
	j.clock.Advance(10 * time.Minute)
	j.verify(b, next, nextCode, password, http.StatusUnauthorized)
	next, nextCode = j.code(b, email, "register")
	j.verify(b, next, nextCode, password, http.StatusNoContent)
	j.choices(b)
	j.clock.Advance(10 * time.Minute)
	r := j.do(t, b, http.MethodGet, "/api/v1/session/account/organizations", nil)
	require.Equal(t, http.StatusUnauthorized, r.Code)
	j.emailLogin(b, email, password, http.StatusNoContent)
	j.choices(b)
}

func TestAccountJourneyLoginLimitWindowAndPasswordReset(t *testing.T) {
	const email, password, newPassword = "limit@example.test", "test-original-password", "test-renewed-password"
	j := newAccountJourney(t)
	b := newBrowser()
	challenge, code := j.code(b, email, "register")
	j.verify(b, challenge, code, password, http.StatusNoContent)
	for range 14 {
		j.emailLogin(b, email, "invalid account password", http.StatusUnauthorized)
	}
	j.emailLogin(b, strings.ToUpper(email), password, http.StatusNoContent)
	for range 15 {
		j.emailLogin(b, email, "invalid account password", http.StatusUnauthorized)
	}
	j.emailLogin(b, strings.ToUpper(email), password, http.StatusTooManyRequests)
	j.clock.Advance(10*time.Minute - time.Second)
	j.emailLogin(b, email, password, http.StatusTooManyRequests)
	j.clock.Advance(time.Second)
	j.emailLogin(b, email, password, http.StatusNoContent)
	for range 15 {
		j.emailLogin(newBrowser(), email, "invalid account password", http.StatusUnauthorized)
	}
	j.emailLogin(newBrowser(), email, password, http.StatusTooManyRequests)
	challenge, code = j.code(newBrowser(), email, "reset")
	reset := newBrowser()
	j.verify(reset, challenge, code, newPassword, http.StatusNoContent)
	j.emailLogin(newBrowser(), email, password, http.StatusUnauthorized)
	j.emailLogin(newBrowser(), email, newPassword, http.StatusNoContent)
	old := j.do(t, b, http.MethodGet, "/api/v1/session/account/organizations", nil)
	require.Equal(t, http.StatusUnauthorized, old.Code)
}

func TestRegistrationDuringMailOutage(t *testing.T) {
	j := accountJourneyWithLocalRegistration(t, true)
	owner, member := newBrowser(), newBrowser()
	opts := j.do(t, owner, http.MethodGet, "/api/v1/session/account/options", nil)
	require.JSONEq(t, `{"email":true,"github":false,"local_registration":true}`, opts.Body.String())
	create := map[string]string{"slug": "outage-org", "username": "owner", "display_name": "Owner", "organization_name": "Outage org", "password": "testing new owner password"}
	r := j.post(owner, "session/organizations", create, http.StatusCreated)
	var result struct {
		RecoveryCode string `json:"recovery_code"`
	}
	require.NoError(t, json.Unmarshal(r.Body.Bytes(), &result))
	require.Len(t, result.RecoveryCode, 43)
	j.member(owner, "outage-org", "administrator")
	j.post(newBrowser(), "session/organizations", create, http.StatusConflict)
	invite := j.post(owner, "member-invitations", map[string]string{"username": "teammate", "role": "developer"}, http.StatusCreated)
	var invitation struct{ Token string }
	require.NoError(t, json.Unmarshal(invite.Body.Bytes(), &invitation))
	join := map[string]string{"slug": "outage-org", "username": "teammate", "display_name": "Teammate", "password": "testing member password", "token": strings.Repeat("x", 43)}
	j.post(member, "session/enrollments", join, http.StatusUnauthorized)
	join["token"] = invitation.Token
	j.post(member, "session/enrollments", join, http.StatusCreated)
	j.member(member, "outage-org", "developer")
	j.post(newBrowser(), "session/enrollments", join, http.StatusUnauthorized)
	require.Empty(t, j.inbox)
}
