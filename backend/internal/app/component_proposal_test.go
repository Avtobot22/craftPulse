package app

import (
	"crypto/tls"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// The only data source for this test is a real Git repository served by git-http-backend.
func TestComponentManifestProposalLifecycle(t *testing.T) {
	fx := newGitFixture(t)
	const name = "components/fixture"
	work := fx.repo(t, name, map[string]string{
		"billing/go.mod": "module example.org/billing\n\ngo 1.24\n",
		"events/go.mod":  "module example.org/events\n\ngo 1.24\n",
	})
	a := newGitAdapterEnv(t, fx)
	e := newProviderConnectionsEnv(t, entity.ProviderGit, func(cfg *tls.Config, _ *loginEnv) *adapterServer {
		return serveTLSAdapter(t, cfg, a.handler)
	})
	c, connTag := e.create(t, map[string]any{
		"name": "Git компонентных границ", "provider": "git", "base_url": a.httpsBase(),
		"adapter_kind": "builtin", "adapter_url": nil, "adapter_key": nil, "credentials": map[string]string{"token": _gitToken},
		"scopes": []map[string]any{{"kind": "repository", "native_scope_id": a.httpsScope(name), "history_from": "2026-01-01T00:00:00Z"}},
	})
	probe := e.probe(t, c.ID)
	require.Equal(t, "succeeded", probe.Status, probe.ReasonCode)
	require.Contains(t, probe.Capabilities, capabilityBody{Capability: entity.ManifestDiscoveryCapability, State: "verified"})
	active := e.activate(t, c.ID, probe.ID, connTag)
	require.Equal(t, http.StatusOK, active.Code, active.Body.String())
	// The source area becomes selectable after its initial collection has normalized the repository.
	e.runner.settle(t)
	e.admin = e.loginEnv.admin(t, "demo")
	page := e.do(t, e.admin, http.MethodGet, "/api/v1/areas?kind=repository", nil)
	require.Equal(t, http.StatusOK, page.Code, page.Body.String())
	areas := decode[struct {
		Data []struct {
			ID        uuid.UUID `json:"id"`
			Supported bool      `json:"component_manifest_discovery"`
		} `json:"data"`
	}](t, page)
	require.Len(t, areas.Data, 1)
	require.True(t, areas.Data[0].Supported)
	area := areas.Data[0].ID
	st, tag := e.structure(t, e.admin)
	in := st.input()
	in.Services = []named{{Name: "Оплата", Status: "active"}, {Name: "События", Status: "active"}}
	in.Projects = []named{{Name: "QA", Status: "active"}}
	rec := e.replace(t, e.admin, tag, in)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	st, tag = e.structure(t, e.admin)
	service := *st.Services[0].ID
	for _, s := range st.Services {
		if s.Name == "Оплата" {
			service = *s.ID
		}
	}
	post := func(match string, serviceID uuid.UUID) (int, structureBody, string) {
		r := e.json(t, e.admin, http.MethodPost, "/api/v1/organization/structure/component-proposals", http.Header{"If-Match": {match}}, map[string]any{"service_id": serviceID, "repository_area_id": area})
		if r.Code != http.StatusOK {
			t.Log(r.Body.String())
			return r.Code, structureBody{}, ""
		}
		return r.Code, decode[structureBody](t, r), r.Header().Get("ETag")
	}
	code, _, _ := post(tag, service)
	require.Equal(t, http.StatusNotFound, code)
	in = st.input()
	in.ProjectAreas = []any{map[string]any{"project_id": st.Projects[0].ID, "area_id": area, "valid_to": nil, "valid_from": nil}}
	rec = e.replace(t, e.admin, tag, in)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	st, tag = e.structure(t, e.admin)
	code, proposed, newTag := post(tag, service)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, proposed.Components, 2)
	reports := e.modules(t).orgs
	reportComponents := func() []entity.Component {
		list, err := reports.ProjectComponents(t.Context(), e.orgID, entity.ID(*st.Projects[0].ID), e.clock.Now())
		require.NoError(t, err)
		return list
	}
	require.Empty(t, reportComponents())
	head := fx.git(t, work, "rev-parse", "HEAD")
	proofs := map[string]bool{}
	for _, raw := range proposed.Components {
		v := raw.(map[string]any)
		require.Equal(t, "proposed", v["status"])
		require.Equal(t, "manifest", v["origin"])
		require.Equal(t, service.String(), v["service_id"])
		path := v["path_prefix"].(string) + "/go.mod"
		proofs[path] = true
		require.Equal(t, map[string]any{"revision": head, "blob": fx.git(t, work, "rev-parse", "HEAD:"+path), "path": path}, v["manifest"])
	}
	require.Equal(t, map[string]bool{"billing/go.mod": true, "events/go.mod": true}, proofs)
	code, _, _ = post(tag, service)
	require.Equal(t, http.StatusPreconditionFailed, code)
	code, again, repeatTag := post(newTag, service)
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, newTag, repeatTag)
	require.Equal(t, proposed.Components, again.Components)
	in = proposed.input()
	for _, raw := range in.Components {
		v := raw.(map[string]any)
		if v["path_prefix"] == "billing" {
			v["status"] = "confirmed"
		} else {
			v["status"] = "rejected"
		}
	}
	// A recorded manifest belongs to the service on which discovery ran.
	first := in.Components[0].(map[string]any)
	for _, other := range in.Services {
		if *other.ID != service {
			first["service_id"] = other.ID.String()
			break
		}
	}
	refused := e.replace(t, e.admin, newTag, in)
	require.Equal(t, http.StatusNotFound, refused.Code, refused.Body.String())
	first["service_id"] = service.String()
	rec = e.replace(t, e.admin, newTag, in)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	st, tag = e.structure(t, e.admin)
	code, again, repeatTag = post(tag, service)
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, tag, repeatTag)
	require.Equal(t, st.Components, again.Components)
	confirmed := reportComponents()
	require.Len(t, confirmed, 1)
	require.Equal(t, "billing", confirmed[0].PathPrefix)
	for _, raw := range again.Components {
		v := raw.(map[string]any)
		if v["path_prefix"] == "billing" {
			require.Equal(t, "confirmed", v["status"])
		} else {
			require.Equal(t, "rejected", v["status"])
		}
	}

	// A fresh probe of an existing active connection rechecks each repository. With the
	// source offline its previously collected area remains, while discovery closes.
	require.NoError(t, os.Rename(filepath.Join(fx.root, name), filepath.Join(fx.root, "retired")))
	rechecked := e.probe(t, c.ID)
	require.Equal(t, "succeeded", rechecked.Status)
	code, _, _ = post(tag, service)
	require.Equal(t, http.StatusNotFound, code)
}
