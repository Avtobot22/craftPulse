package app

import (
	"errors"
	"fmt"
	"sync"

	"bytes"
	"encoding/json"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	auditrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	authrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/auth"
	connectrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/connect"
	orgrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/org"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/audit"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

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
	recovery := post(owner, "session/organizations", reg, 201)["recovery_code"].(string)
	post(newBrowser(), "session/organizations", reg, 409)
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
	link := post(owner, "member-invitations", inv, 201)["token"].(string)
	join := map[string]string{"slug": "entry-qa", "username": "teammate", "display_name": "Team Member", "password": "member-password", "token": link}
	renew := post(owner, "member-invitations", inv, 201)["token"].(string)
	post(member, "session/enrollments", join, 401)
	join["token"] = renew
	post(member, "session/enrollments", join, 201)
	me(member, "developer")
	post(newBrowser(), "session/enrollments", join, 401)
	post(member, "member-invitations", inv, 403)
	post(owner, "session/logout", nil, 204)
	login := map[string]string{"slug": "entry-qa", "username": "owner", "password": reg["password"]}
	post(owner, "session/local", login, 204)
	me(owner, "administrator")
	reset := map[string]string{"slug": "entry-qa", "username": "owner", "password": "replacement-password", "recovery_code": recovery}
	post(newBrowser(), "session/recovery", reset, 200)
	require.Equal(t, 401, e.do(t, owner, "GET", "/api/v1/me", nil).Code)
	post(newBrowser(), "session/recovery", reset, 401)
	login["password"] = reset["password"]
	post(owner, "session/local", login, 204)
	me(owner, "administrator")
	inv["username"] = "another"
	link = post(owner, "member-invitations", inv, 201)["token"].(string)
	e.clock.Advance(49 * time.Hour)
	join["username"], join["token"] = "another", link
	post(newBrowser(), "session/enrollments", join, 401)
}

func TestConcurrentPublicOrganizationRegistration(t *testing.T) {
	e := newLoginEnv(t)
	uc := auth.New(auth.Deps{Repo: authrepo.NewRepo(e.app), Tx: persistent.NewTransactor(e.app), Users: e.modules(t).orgs, Auditor: audit.New(auditrepo.NewRepo(e.app), persistent.NewTransactor(e.app), e.clock), Clock: e.clock})
	accounts := auth.NewLocalAccounts(uc, authrepo.NewRepo(e.app), e.modules(t).orgs, orgrepo.NewRepo(e.app), newID, connectrepo.NewRepo(e.app), false)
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
