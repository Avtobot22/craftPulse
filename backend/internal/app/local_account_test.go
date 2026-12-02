package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	auditrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	authrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/auth"
	connectrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/connect"
	orgrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/org"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/audit"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
)

func legacyAccounts(t *testing.T, e *loginEnv) *auth.LocalAccounts {
	t.Helper()
	repo := authrepo.NewRepo(e.app)
	tx := persistent.NewTransactor(e.app)
	orgs := e.modules(t).orgs
	uc := auth.New(auth.Deps{Repo: repo, Tx: tx, Users: orgs, Auditor: audit.New(auditrepo.NewRepo(e.app), tx, e.clock), Clock: e.clock})
	return auth.NewLocalAccounts(uc, repo, orgs, orgrepo.NewRepo(e.app), newID, connectrepo.NewRepo(e.app), false)
}

func TestLocalOrganizationLifecycle(t *testing.T) {
	e := newLoginEnv(t)
	owner, member := newBrowser(), newBrowser()
	headers := http.Header{"Origin": {_site}, "Content-Type": {"application/json"}}
	post := func(b *browser, path string, fields map[string]string, want int) map[string]any {
		t.Helper()
		data, err := json.Marshal(fields)
		require.NoError(t, err)
		rec := e.send(t, b, "POST", "/api/v1/"+path, headers, bytes.NewReader(data))
		require.Equal(t, want, rec.Code, "operation %s", path)
		var out map[string]any
		if rec.Body.Len() > 0 {
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
		}
		return out
	}
	reg := map[string]string{"slug": "entry-qa", "organization_name": "QA workspace", "username": "owner", "display_name": "Owner", "password": "registration-password"}
	post(owner, "session/organizations", reg, http.StatusForbidden)

	// Existing local credentials predate verified account registration.
	accounts := legacyAccounts(t, e)
	existingOwner, err := accounts.Enroll(t.Context(), entity.LocalAccountForm{
		Slug: reg["slug"], OrganizationName: reg["organization_name"],
		Username: reg["username"], DisplayName: reg["display_name"], Password: entity.Secret(reg["password"]),
	}, true, "")
	require.NoError(t, err)
	login := map[string]string{"slug": reg["slug"], "username": reg["username"], "password": reg["password"]}
	post(owner, "session/local", login, http.StatusNoContent)
	me := func(b *browser, role string) {
		t.Helper()
		rec := e.do(t, b, "GET", "/api/v1/me", nil)
		require.Equal(t, 200, rec.Code)
		var data struct {
			Roles        []struct{ Role string }
			Organization struct{ Slug string }
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &data))
		require.Equal(t, "entry-qa", data.Organization.Slug)
		require.Len(t, data.Roles, 1)
		require.Equal(t, role, data.Roles[0].Role)
	}
	me(owner, "administrator")
	inv := map[string]string{"username": "teammate", "role": "developer"}
	token := post(owner, "member-invitations", inv, http.StatusCreated)["token"].(string)
	join := map[string]string{"slug": reg["slug"], "username": inv["username"], "display_name": "Team Member", "password": "member-password", "token": token}
	post(member, "session/enrollments", join, http.StatusForbidden)
	_, err = accounts.Enroll(t.Context(), entity.LocalAccountForm{
		Slug: join["slug"], Username: join["username"], DisplayName: join["display_name"],
		Password: entity.Secret(join["password"]), InvitationToken: entity.Secret(token),
	}, false, "")
	require.NoError(t, err)
	post(member, "session/local", map[string]string{"slug": join["slug"], "username": join["username"], "password": join["password"]}, http.StatusNoContent)
	me(member, "developer")
	post(member, "member-invitations", inv, 403)
	post(owner, "session/logout", nil, 204)
	post(owner, "session/local", login, 204)
	me(owner, "administrator")
	reset := map[string]string{"slug": "entry-qa", "username": "owner", "password": "replacement-password", "recovery_code": existingOwner.RecoveryCode}
	post(newBrowser(), "session/recovery", reset, 200)
	require.Equal(t, 401, e.do(t, owner, "GET", "/api/v1/me", nil).Code)
	post(newBrowser(), "session/recovery", reset, 401)
	post(newBrowser(), "session/local", login, http.StatusUnauthorized)
	login["password"] = reset["password"]
	post(owner, "session/local", login, 204)
	me(owner, "administrator")
}

func TestConcurrentPublicOrganizationRegistration(t *testing.T) {
	e := newLoginEnv(t)
	accounts := legacyAccounts(t, e)
	var wg sync.WaitGroup
	var got [2]error
	start := make(chan struct{})
	for i := range got {
		wg.Go(func() {
			<-start
			form := entity.LocalAccountForm{Slug: "same-slug", OrganizationName: "Example", DisplayName: "Owner", Username: fmt.Sprintf("owner%d", i), Password: "example-password"}
			_, got[i] = accounts.Enroll(t.Context(), form, true, "")
		})
	}
	close(start)
	wg.Wait()
	won, conflicts := 0, 0
	for _, err := range got {
		switch {
		case err == nil:
			won++
		case errors.Is(err, entity.ErrStateConflict):
			conflicts++
		default:
			t.Fatal(err)
		}
	}
	require.Equal(t, 1, won)
	require.Equal(t, 1, conflicts)
}
