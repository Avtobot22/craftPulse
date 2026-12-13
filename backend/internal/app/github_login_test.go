package app

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	httpctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/http"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/githubidentity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/oidc"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

type githubTransport func(*http.Request) (*http.Response, error)

func (f githubTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestGitHubBrowserLoginAndExplicitLink(t *testing.T) {
	e := newLoginEnv(t)
	reg := prometheus.NewRegistry()
	modules := e.modules(t)
	inbox := accountInbox{}
	modules.accountSender = inbox
	journey := accountJourney{loginEnv: e, t: t, inbox: inbox}
	var challenge string
	calls := 0
	transport := githubTransport(func(req *http.Request) (*http.Response, error) {
		var body string
		switch req.URL.String() {
		case "https://github.com/login/oauth/access_token":
			require.Equal(t, http.MethodPost, req.Method)
			require.NoError(t, req.ParseForm())
			require.Equal(t, "fixture-client-secret", req.PostForm.Get("client_secret"))
			require.Equal(t, "fixture-code", req.PostForm.Get("code"))
			require.Equal(t, _site+"/auth/github/callback", req.PostForm.Get("redirect_uri"))
			verifier := req.PostForm.Get("code_verifier")
			require.Len(t, verifier, 43)
			hash := sha256.Sum256([]byte(verifier))
			require.Equal(t, challenge, base64.RawURLEncoding.EncodeToString(hash[:]))
			e.secrets = append(e.secrets, verifier)
			body = `{"access_token":"fixture-github-user-token","token_type":"bearer"}`
		case "https://api.github.com/user":
			require.Equal(t, http.MethodGet, req.Method)
			require.Equal(t, "Bearer fixture-github-user-token", req.Header.Get("Authorization"))
			// Deliberately larger than a JSON float's safe integer precision.
			body = `{"id":9007199254740993,"login":"renamed","email":"unused@example.test"}`
		default:
			t.Fatalf("unexpected OAuth endpoint %s", req.URL.Host+req.URL.Path)
		}
		calls++
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})
	modules.githubProvider = githubidentity.New(&http.Client{Transport: transport}, "fixture-client", "fixture-client-secret", _site)
	api := newAPI(e.app, e.keyring, oidc.New(e.idp.srv.Client()), e.clock, _site, reg, modules)

	e.router = httpctrl.NewRouter(zerolog.New(e.logs), reg, health.Probes{}, api)
	e.secrets = append(e.secrets, "fixture-code", "fixture-client-secret", "fixture-github-user-token")
	const start = "/api/v1/session/github/start"
	const callback = "/auth/github/callback"
	origin := http.Header{"Origin": {_site}, "Content-Type": {"application/json"}}
	begin := func(b *browser, intent, slug string) string {
		t.Helper()
		form := map[string]string{"intent": intent}
		if slug != "" {
			form["slug"] = slug
		}
		dataBody, err := json.Marshal(form)
		require.NoError(t, err)
		rec := e.send(t, b, "POST", start, origin, strings.NewReader(string(dataBody)))
		require.Equal(t, 200, rec.Code, rec.Body.String())
		require.Len(t, b.cookies["__Host-cp_github"], 43)
		var res struct {
			URL string `json:"url"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
		target, err := url.Parse(res.URL)
		require.NoError(t, err)
		require.Equal(t, "github.com", target.Host)
		require.Equal(t, "/login/oauth/authorize", target.Path)
		data := target.Query()
		require.Equal(t, "S256", data.Get("code_challenge_method"))
		require.False(t, data.Has("scope"))
		challenge = data.Get("code_challenge")
		state := data.Get("state")
		require.Len(t, state, 43)
		e.secrets = append(e.secrets, state)
		return state
	}
	finish := func(b *browser, state string) string {
		rec := e.do(t, b, "GET", callback+"?code=fixture-code&state="+state, nil)
		require.Equal(t, 302, rec.Code)
		require.Equal(t, "no-referrer", rec.Header().Get("Referrer-Policy"))
		return rec.Header().Get("Location")
	}
	anon := newBrowser()
	require.Equal(t, 401, e.send(t, anon, "POST", start, origin, strings.NewReader(`{"intent":"link"}`)).Code)
	require.Equal(t, 403, e.send(t, anon, "POST", start, http.Header{"Content-Type": {"application/json"}}, strings.NewReader(`{"intent":"login"}`)).Code)

	jpost := func(b *browser, intent, slug string, status int) {
		t.Helper()
		journey.post(b, "session/github/start", map[string]string{"intent": intent, "slug": slug}, status)
	}
	jpost(anon, "login", "", 422)
	jpost(anon, "login", "demo", 403)
	jpost(anon, "login", "unknown", 403)
	admin := e.admin(t, "demo")
	original := journey.member(admin, "demo", "administrator")
	jpost(admin, "link", "", 403)
	source := e.addLoginSource(t, e.orgID, "github", "active")
	e.addLoginSource(t, e.otherID, "github", "active")
	options := e.do(t, anon, "GET", "/api/v1/session/account/options", nil)
	require.JSONEq(t, `{"github":false,"email":true,"local_registration":false}`, options.Body.String())

	state := begin(anon, "login", "demo")
	attemptCookie := anon.cookies["__Host-cp_github"]
	legacyKey := sha256.Sum256([]byte(attemptCookie))
	var legacyRows int
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT count(*) FROM auth.github_login_attempt WHERE cookie_hash=$1", legacyKey[:]).Scan(&legacyRows))
	require.Zero(t, legacyRows)
	require.Equal(t, "/login?github_error=expired", finish(anon, strings.Repeat("x", len(state))))
	require.Zero(t, calls)
	require.Equal(t, attemptCookie, anon.cookies["__Host-cp_github"])
	require.Equal(t, "/login/demo?github_error=unlinked", finish(anon, state))
	require.Empty(t, anon.cookies["__Host-cp_session"])
	anon.cookies["__Host-cp_github"] = attemptCookie
	require.Equal(t, "/login?github_error=expired", finish(anon, state))
	require.Equal(t, 2, calls)
	require.Equal(t, "/account/security?github_error=unlinked", finish(admin, begin(admin, "link", "")))
	challengeID, code := journey.code(admin, "linked@example.test", "link")
	journey.verify(admin, challengeID, code, "confirmed test password", 204)
	toggleSource := func(active bool) {
		t.Helper()
		status := "draft"
		if active {
			status = "active"
		}
		_, err := e.owner.Exec(t.Context(), "UPDATE connect.connection SET status=$2 WHERE id=$1", source, status)
		require.NoError(t, err)
	}
	state = begin(admin, "link", "")
	toggleSource(false)
	require.Equal(t, "/account/security?github_error=unavailable", finish(admin, state))
	toggleSource(true)
	require.Equal(t, "/account/security?linked=github", finish(admin, begin(admin, "link", "")))
	var native string
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT github_id FROM auth.account_identity WHERE email='linked@example.test'").Scan(&native))
	require.Equal(t, "9007199254740993", native)
	jpost(anon, "login", "other", 403) // A configured organization still in setup cannot accept GitHub logins.
	e.admin(t, "other")
	require.Equal(t, "/login/other?github_error=unlinked", finish(anon, begin(anon, "login", "other")))
	require.Empty(t, anon.cookies["__Host-cp_session"])
	state = begin(anon, "login", "demo")
	toggleSource(false)
	require.Equal(t, "/login/demo?github_error=unavailable", finish(anon, state))
	require.Empty(t, anon.cookies["__Host-cp_session"])
	toggleSource(true)
	require.Equal(t, "/#github-login-complete", finish(anon, begin(anon, "login", "demo")))
	require.Equal(t, original.User.ID, journey.member(anon, "demo", "administrator").User.ID)
	require.Empty(t, anon.cookies["__Host-cp_account"])
	require.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM auth.account_grant"))

	state = begin(admin, "link", "")
	require.Equal(t, 204, e.do(t, admin, "POST", "/api/v1/session/logout", origin).Code)
	require.Equal(t, "/account/security?github_error=expired", finish(admin, state))
	state = begin(anon, "login", "demo")
	e.clock.Advance(auth.GitHubLoginTTL)
	prev := calls
	require.Equal(t, "/login?github_error=expired", finish(anon, state))
	require.Equal(t, prev, calls)
	state = begin(anon, "login", "demo")
	cancel := e.do(t, anon, "GET", callback+"?state="+state+"&error=access_denied", nil)
	require.Equal(t, "/login/demo?github_error=cancelled", cancel.Header().Get("Location"))
	require.Equal(t, prev, calls)
	blocked := newBrowser()
	state = begin(blocked, "login", "demo")
	_, err := e.owner.Exec(t.Context(), "UPDATE org.app_user SET status='blocked', blocked_at=now() WHERE id=$1", original.User.ID)
	require.NoError(t, err)
	require.Equal(t, "/login/demo?github_error=unlinked", finish(blocked, state))
	require.Empty(t, blocked.cookies["__Host-cp_session"])
	t.Run("local member links and signs in without email", func(t *testing.T) {
		const slug = "github-local"
		accounts := legacyAccounts(t, e)
		form := entity.LocalAccountForm{Slug: slug, OrganizationName: "Local team", Username: "owner", DisplayName: "Owner", Password: "local-test-password"}
		_, err := accounts.Enroll(t.Context(), form, true, "")
		require.NoError(t, err)
		local := newBrowser()
		journey.post(local, "session/local", map[string]string{"slug": slug, "username": "owner", "password": "local-test-password"}, 204)
		member := journey.member(local, slug, "administrator")
		e.addLoginSource(t, entity.ID(member.Organization.ID), "github", "active")
		assertSource := func(state string) {
			t.Helper()
			rec := e.do(t, local, http.MethodGet, "/api/v1/me/source-links", nil)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			validateSourceResponse(t, rec, "SourceLinkList")
			require.Contains(t, rec.Body.String(), `"authorization_method":"github_identity"`)
			require.NotContains(t, rec.Body.String(), "9007199254740993")
			links := decode[sourceLinksBody](t, rec)
			require.Len(t, links.Data, 1)
			require.Equal(t, state, links.Data[0].State)
		}
		assertSource("not_linked")
		require.Equal(t, "/account/security?linked=github", finish(local, begin(local, "link", "")))
		assertSource("linked")
		require.Equal(t, "/account/security?linked=github", finish(local, begin(local, "link", "")))
		logged := newBrowser()
		require.Equal(t, "/#github-login-complete", finish(logged, begin(logged, "login", slug)))
		require.Equal(t, member.User.ID, journey.member(logged, slug, "administrator").User.ID)
		inv := journey.post(local, "member-invitations", map[string]string{"username": "teammate", "role": "developer"}, 201)
		var invite struct{ Token string }
		require.NoError(t, json.Unmarshal(inv.Body.Bytes(), &invite))
		form.Username, form.DisplayName, form.InvitationToken = "teammate", "Teammate", entity.Secret(invite.Token)
		_, err = accounts.Enroll(t.Context(), form, false, "")
		require.NoError(t, err)
		other := newBrowser()
		journey.post(other, "session/local", map[string]string{"slug": slug, "username": "teammate", "password": "local-test-password"}, 204)
		require.Equal(t, "/account/security?github_error=conflict", finish(other, begin(other, "link", "")))
	})
}
