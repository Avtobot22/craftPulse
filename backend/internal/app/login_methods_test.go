package app

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	httpctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/http"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/githubidentity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/oidc"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

func TestOrganizationLoginMethods(t *testing.T) {
	e := newLoginEnv(t)
	setup := func(github bool) {
		reg := prometheus.NewRegistry()
		m := e.modules(t)
		if github {
			m.githubProvider = githubidentity.New(http.DefaultClient, "client", "fixture-unused", _site)
		}
		api := newAPI(e.app, e.keyring, oidc.New(e.idp.srv.Client()), e.clock, _site, reg, m)
		e.router = httpctrl.NewRouter(zerolog.New(e.logs), reg, health.Probes{}, api)
	}
	methods := func(slug string, github bool, host string) {
		t.Helper()
		r := e.do(t, newBrowser(), http.MethodGet, "/api/v1/session/methods/"+slug, nil)
		require.Equal(t, 200, r.Code)
		var got map[string]any
		require.NoError(t, json.Unmarshal(r.Body.Bytes(), &got))
		require.Equal(t, map[string]any{"local": false, "github": github, "sso_host": host}, got)
	}

	setup(true)
	methods("demo", false, "")
	gitlab := e.addLoginSource(t, e.orgID, "gitlab", "draft")
	e.addLoginSource(t, e.otherID, "github", "active")
	methods("demo", false, "")
	methods("other", false, "")
	e.admin(t, "other")
	methods("other", true, "")
	_, err := e.owner.Exec(t.Context(), `UPDATE connect.connection SET status='active' WHERE id=$1`, gitlab)
	require.NoError(t, err)
	issuer, err := url.Parse(e.idp.issuer())
	require.NoError(t, err)
	methods("demo", false, issuer.Host)
	github := e.addLoginSource(t, e.orgID, "github", "active")
	methods("demo", false, issuer.Host)
	e.admin(t, "demo")
	methods("demo", true, issuer.Host)
	setup(false)
	methods("demo", false, issuer.Host)
	setup(true)
	_, err = e.owner.Exec(t.Context(), `UPDATE connect.connection SET status='access_lost',access_lost_at=now() WHERE id=$1`, github)
	require.NoError(t, err)
	methods("demo", false, issuer.Host)
	_, err = e.owner.Exec(t.Context(), `UPDATE auth.provider_registration SET status='disabled' WHERE organization_id=$1`, uuid.UUID(e.orgID))
	require.NoError(t, err)
	methods("demo", false, "")
}

func (e *loginEnv) addLoginSource(t *testing.T, orgID entity.ID, provider, status string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	err := e.owner.QueryRow(t.Context(), `WITH instance AS (
   INSERT INTO connect.source_instance(organization_id,provider,instance_key) VALUES($1,$2,$2) RETURNING id
   ) INSERT INTO connect.connection(organization_id,instance_id,name,adapter_kind,contract_version,access_mode,status,row_version,created_by,created_at,sync_paused)
      SELECT $1,id,$2,'builtin','1','service_account',$3,1,uuidv7(),now(),false FROM instance RETURNING id`, uuid.UUID(orgID), provider, status).Scan(&id)
	require.NoError(t, err)
	return id
}
