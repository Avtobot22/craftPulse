package app

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/adapter/confluencedc"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk/contracttest"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
)

const (
	_confluenceHost      = "confluence.example"
	_confluenceToken     = "fixture-dc-collect"
	_confluenceUserToken = "fixture-dc-user"
	_confluenceSpace     = "ORGA"
	_confluenceContext   = "/wiki"
	_confluenceTitle     = "Fixture private page title"
	_confluenceText      = "Guide & notes. TRAINING-SECRET-MARKER-233"
	_confluenceStorage   = `<h2>Guide &amp; notes.</h2><ac:structured-macro ac:name="code"><ac:rich-text-body>OMIT MACRO</ac:rich-text-body></ac:structured-macro><ac:image><ri:attachment ri:filename="OMIT ATTACHMENT"/></ac:image><p>TRAINING-SECRET-MARKER-233</p>`
)

// These synthetic REST responses exercise DC wire shapes. The published dataset describes Cloud.
//
//go:embed testdata/confluencedc/responses.json
var confluenceResponses []byte

type confluenceFixture struct {
	responses      map[string]json.RawMessage
	pages          []map[string]json.RawMessage
	history        []json.RawMessage
	failure        atomic.Int32
	spaceStatus    atomic.Int32
	userStatus     atomic.Int32
	historyGap     atomic.Bool
	historyChanged atomic.Bool
	pageSlow       atomic.Bool
	userRevoked    atomic.Bool
	refuseRefresh  atomic.Bool
	refreshDelay   atomic.Bool
	refreshCalls   atomic.Int32
	exchangeCalls  atomic.Int32
	movePage       atomic.Bool
	openAncestor   atomic.Bool
	revisedPage    atomic.Bool
}

func (f *confluenceFixture) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == _confluenceContext+"/rest/oauth2/latest/token" {
		f.oauth(w, r)
		return
	}
	token := r.Header.Get("Authorization")
	userToken := _confluenceUserToken
	if f.refreshCalls.Load() > 0 && !f.refuseRefresh.Load() {
		userToken = _confluenceRotatedToken
	}
	asUser := token == "Bearer "+userToken && !f.userRevoked.Load()
	if token != "Bearer "+_confluenceToken && !asUser {
		writeConfluenceResponse(w, http.StatusUnauthorized, f.responses["denied"])
		return
	}
	path, ok := strings.CutPrefix(r.URL.Path, _confluenceContext+"/rest/api/")
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch path {
	case "settings/systemInfo":
		_, _ = w.Write(f.responses["system"])
	case "user/current":
		if status := f.userStatus.Load(); asUser && status != 0 {
			writeConfluenceResponse(w, int(status), f.responses["denied"])
			return
		}
		_, _ = w.Write(f.responses["user"])
	case "space/" + _confluenceSpace:
		if status := f.spaceStatus.Load(); asUser && status != 0 {
			writeConfluenceResponse(w, int(status), f.responses["denied"])
			return
		}
		_, _ = w.Write(f.responses["space"])
	case "content/999":
		if f.pageSlow.Load() {
			<-r.Context().Done()
			return
		}
		writeConfluenceResponse(w, http.StatusNotFound, f.responses["denied"])
	case "content":
		f.inventory(w, r)
	case "content/104/version":
		writeConfluenceCollection(w, r, "content/104/version", []json.RawMessage{f.pages[2]["version"]})
	case "content/101/version":
		rows := f.history
		if f.historyGap.Load() {
			rows = []json.RawMessage{f.history[0], f.history[2]}
		}
		if f.historyChanged.Load() {
			rows = slices.Clone(rows)
			rows[0] = json.RawMessage(`{"number":3,"when":"2026-11-23T08:00:00Z"}`)
		}
		writeConfluenceCollection(w, r, "content/101/version", rows)
	default:
		f.content(w, path, asUser)
	}
}

func (f *confluenceFixture) inventory(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("spaceKey") != _confluenceSpace {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	switch status := f.failure.Load(); {
	case status > 0:
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(int(status))
	case status == -1 && r.URL.Query().Get("start") != "0":
		_, _ = io.WriteString(w, `{"results":[`)
	case status == -2:
		<-r.Context().Done()
	default:
		rows := make([]map[string]json.RawMessage, len(f.pages))
		for i := range f.pages {
			rows[i] = f.page(i)
		}
		if !strings.Contains(r.URL.Query().Get("expand"), "ancestors") {
			for _, page := range rows {
				delete(page, "ancestors")
			}
		}
		writeConfluenceCollection(w, r, "content", rows)
	}
}

func writeConfluenceCollection[T any](w http.ResponseWriter, r *http.Request, endpoint string, rows []T) {
	start, _ := strconv.Atoi(r.URL.Query().Get("start"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if start < 0 || start > len(rows) || limit < 1 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	end := min(start+min(limit, 2), len(rows))
	links := map[string]string{}
	if end < len(rows) {
		links["next"] = _confluenceContext + "/rest/api/" + endpoint + "?start=" + strconv.Itoa(end)
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"results": rows[start:end], "start": start, "size": end - start, "_links": links})
}

func (f *confluenceFixture) page(i int) map[string]json.RawMessage {
	page := maps.Clone(f.pages[i])
	if f.revisedPage.Load() && string(page["id"]) == `"104"` {
		page["version"] = json.RawMessage(`{"number":2,"when":"2026-11-22T09:00:00Z","by":{"userKey":"user-4"}}`)
	}
	return page
}

func (f *confluenceFixture) content(w http.ResponseWriter, path string, asUser bool) {
	if asUser && !f.openAncestor.Load() {
		switch path {
		case "content/101":
			writeConfluenceResponse(w, http.StatusForbidden, f.responses["denied"])
			return
		case "content/102":
			writeConfluenceResponse(w, http.StatusNotFound, f.responses["denied"])
			return
		}
	}
	switch path {
	case "content/101/restriction/byOperation/read":
		key := "restricted"
		if f.openAncestor.Load() {
			key = "unrestricted"
		}
		_, _ = w.Write(f.responses[key])
	case "content/105/restriction/byOperation/read":
		w.WriteHeader(http.StatusForbidden)
	case "content/102/restriction/byOperation/read", "content/103/restriction/byOperation/read", "content/104/restriction/byOperation/read":
		_, _ = w.Write(f.responses["unrestricted"])
	default:
		for i := range f.pages {
			page := f.page(i)
			var id string
			_ = json.Unmarshal(page["id"], &id)
			if path == "content/"+id {
				payload := make(map[string]any, len(page)+3)
				for k, v := range page {
					payload[k] = v
				}
				if id == "104" && f.movePage.Load() {
					payload["space"] = map[string]string{"key": "OTHER"}
				}
				payload["title"] = _confluenceTitle
				storage := _confluenceStorage
				if id == "104" && f.revisedPage.Load() {
					storage = "<p>Updated guide. " + ingestMarker() + "</p>"
				}
				payload["body"] = map[string]any{"storage": map[string]string{"value": storage}}
				_ = json.NewEncoder(w).Encode(payload)
				return
			}
		}
		w.WriteHeader(http.StatusNotFound)
	}
}

type confluenceTestEnv struct {
	gitLabTestEnv
	client *adaptersdk.SourceClient
	db     adapterDB
}

func newConfluenceTestEnv(t *testing.T) (confluenceTestEnv, *confluenceFixture) {
	t.Helper()
	f := &confluenceFixture{}
	require.NoError(t, json.Unmarshal(confluenceResponses, &f.responses))
	require.NoError(t, json.Unmarshal(f.responses["pages"], &f.pages))
	require.NoError(t, json.Unmarshal(f.responses["history"], &f.history))
	ca := newTestCA(t, "Confluence fixtures")
	upstream := httptest.NewUnstartedServer(f)
	upstream.TLS, _ = ca.serverTLS(t, time.Now().Add(time.Hour), _confluenceHost)
	upstream.StartTLS()
	t.Cleanup(upstream.Close)
	client := adaptersdk.NewSourceClient(adaptersdk.ClientConfig{
		RootCAs: ca.pool, Timeout: 3 * time.Second, Resolver: mapResolver{_confluenceHost: _gitPublic},
		Connect: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, upstream.Listener.Addr().String())
		},
	})
	e := confluenceTestEnv{db: newAdapterDB(t, true), client: client}
	scope := adaptersdk.ScopeRef{Kind: adaptersdk.ScopeRefKindWikiSpace, NativeScopeId: _confluenceSpace}
	e.target = contracttest.Target{
		ServiceKey: _adapterKey, Organization: uuid.NewString(), Connection: uuid.NewString(),
		Secret:   `{"token":"` + _confluenceToken + `","edition":"Data Center","version":"9.2.4","oauth2_incoming":true}`,
		Probe:    adaptersdk.ProbeInput{BaseUrl: "https://CONFLUENCE.example:443" + _confluenceContext + "/", Scopes: []adaptersdk.ScopeRef{scope}},
		Fetch:    adaptersdk.FetchInput{SchemaId: adaptersdk.FetchInputSchemaIdDocuments, Scope: scope, Limit: 2, ObjectKeys: []adaptersdk.ObjectKey{}},
		Manifest: adaptersdk.ManifestInput{SchemaId: adaptersdk.ManifestInputSchemaIdDocuments, Scope: scope, Limit: 2},
		CheckAccess: &adaptersdk.CheckAccessInput{UserId: uuid.New(), AccountNativeId: "fixture-user", Items: []adaptersdk.AccessItem{
			{ItemKind: adaptersdk.AccessItemItemKindArea, AreaKind: new(adaptersdk.AccessItemAreaKindWikiSpace), NativeId: _confluenceSpace},
			{ItemKind: adaptersdk.AccessItemItemKindObject, ObjectKind: new(adaptersdk.AccessItemObjectKindDocument), NativeId: "102"},
		}},
	}
	e.gitLabTestEnv = e.newReplica(t)
	return e, f
}

func (e confluenceTestEnv) newReplica(t *testing.T) gitLabTestEnv {
	t.Helper()
	logs := &lockedBuffer{}
	handler, err := adaptersdk.NewHandler(adaptersdk.Options{
		Source: confluencedc.New(e.client), Store: adaptersdk.NewStore(e.db.pool(t, "app"), adapterKeyring(t)),
		ServiceKeys: []string{_adapterKey}, Log: zerolog.New(logs), Probes: health.Probes{Ready: &health.Readiness{}}, SpoolDir: t.TempDir(),
	})
	require.NoError(t, err)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	target := e.target
	target.BaseURL = srv.URL
	return gitLabTestEnv{target: target, logs: logs}
}

func TestContract_ConfluenceDCAdapter(t *testing.T) {
	t.Parallel()
	e, _ := newConfluenceTestEnv(t)
	contracttest.Run(t, e.target)
}

func TestConfluenceDCInventory(t *testing.T) {
	t.Parallel()
	e, f := newConfluenceTestEnv(t)
	probe := e.probe(t)
	assert.Equal(t, "fixture-dc-server", probe.InstanceKey)
	assert.Equal(t, new("9.2.4"), probe.Version)
	assert.Equal(t, new("Data Center"), probe.Edition)
	assert.Equal(t, new(adaptersdk.ProbeResultAccessModeUserToken), probe.AccessMode)
	require.Len(t, probe.Capabilities, 1)
	assert.Equal(t, adaptersdk.CapabilityStateVerified, probe.Capabilities[0].State)
	inventory := confluenceManifest(t, e.gitLabTestEnv)
	require.Len(t, inventory, 4)
	for id, state := range map[string]adaptersdk.ManifestItemWikiAclState{
		"101": adaptersdk.ManifestItemWikiAclStateRestricted,
		"102": adaptersdk.ManifestItemWikiAclStateRestricted,
		"103": adaptersdk.ManifestItemWikiAclStateUnknown,
		"104": adaptersdk.ManifestItemWikiAclStateUnrestricted,
	} {
		assert.Equal(t, &state, inventory[id].WikiAclState, id)
	}

	first := confluenceFetch(t, e.gitLabTestEnv)
	second := confluenceFetch(t, e.gitLabTestEnv)
	assert.Equal(t, first, second)
	require.Len(t, first, 6)
	for id, revision := range map[string]string{"101": "3", "102": "1", "103": "1", "104": "1"} {
		assert.Equal(t, &revision, inventory[id].Version, id)
		p := first[id+"/"+revision]
		assert.Equal(t, new("https://confluence.example/wiki/pages/viewpage.action?pageId="+id), p.SourceUrl)
		assert.Equal(t, new(_confluenceTitle), p.Title)
		sum := sha256.Sum256([]byte(_confluenceText))
		assert.Equal(t, new(hex.EncodeToString(sum[:])), p.ContentSha256)
	}
	assert.Equal(t, new("101"), first["101/3"].Restriction)
	assert.Equal(t, new("101"), first["102/1"].Restriction)
	assert.Equal(t, new([]string{"101"}), first["102/1"].AncestorNativeIds)
	assert.Equal(t, envelope.DocumentV1AclStateUnknown, first["103/1"].AclState)
	assert.Equal(t, new([]string{"105"}), first["103/1"].AncestorNativeIds)
	assert.Equal(t, envelope.DocumentV1AclStateKnown, first["104/1"].AclState)
	assert.Nil(t, first["104/1"].Restriction)
	assert.Equal(t, new("user-1"), first["101/3"].AuthorNativeId)
	assert.Equal(t, new("user-2"), first["101/2"].AuthorNativeId)
	assert.Equal(t, new("user-3"), first["101/1"].AuthorNativeId)
	assert.Nil(t, first["101/2"].ContentPath)
	assert.Nil(t, first["101/1"].ContentSha256)

	t.Run("an inherited restriction changes without a page edit", func(t *testing.T) {
		f.openAncestor.Store(true)
		open := confluenceManifest(t, e.gitLabTestEnv)["102"]
		assert.Equal(t, new(adaptersdk.ManifestItemWikiAclStateUnrestricted), open.WikiAclState)
		f.openAncestor.Store(false)
		closed := confluenceManifest(t, e.gitLabTestEnv)["102"]
		assert.Equal(t, new(adaptersdk.ManifestItemWikiAclStateRestricted), closed.WikiAclState)
		assert.Equal(t, open.Version, closed.Version)
		assert.Equal(t, open.UpdatedAt, closed.UpdatedAt)

		in := e.target.Fetch
		in.Cursor = &adaptersdk.Cursor{ModifiedAt: open.UpdatedAt.Add(time.Hour), NativeId: "102"}
		page, _ := e.fetch(t, in)
		assert.True(t, page.Manifest.Selection.End)

		in.Cursor = nil
		in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindDocument, NativeId: "102"}}
		page, res := e.fetch(t, in)
		require.Len(t, res.Records, 1)
		rec, found, err := page.Record(res.Records[0].No)
		require.NoError(t, err)
		require.True(t, found)
		var child envelope.DocumentV1
		require.NoError(t, json.Unmarshal(rec.Payload, &child))
		assert.Equal(t, new("101"), child.Restriction)
		assert.Equal(t, open.Version, rec.SourceRevision)
		assert.Equal(t, first["102/1"].ContentSha256, child.ContentSha256)
	})

	in := e.target.Fetch
	in.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindDocument, NativeId: "101"}}
	f.historyGap.Store(true)
	partial, result := e.fetch(t, in)
	assert.Equal(t, envelope.ManifestCompletenessPartial, partial.Manifest.Completeness)
	require.Len(t, result.Records, 2)
	f.historyGap.Store(false)
	full, result := e.fetch(t, in)
	assert.Equal(t, envelope.ManifestCompletenessComplete, full.Manifest.Completeness)
	require.Len(t, result.Records, 3)

	f.historyChanged.Store(true)
	status, body := e.call(t, http.MethodPost, "fetch", in)
	require.Equal(t, http.StatusServiceUnavailable, status)
	var unavailable adaptersdk.AdapterError
	require.NoError(t, json.Unmarshal(body, &unavailable))
	assert.Equal(t, adaptersdk.AdapterErrorCodeUnavailable, unavailable.Code)
	f.historyChanged.Store(false)

	f.movePage.Store(true)
	target := e.target.Fetch
	target.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindDocument, NativeId: "104"}}
	pack, _ := e.fetch(t, target)
	assert.Equal(t, envelope.ManifestCompletenessPartial, pack.Manifest.Completeness)
	effectiveAccess(t, e.gitLabTestEnv)
	logs := e.logs.String()
	assert.Contains(t, logs, "Confluence request")
	for _, value := range []string{_confluenceToken, _confluenceUserToken, _confluenceTitle, _confluenceText, "TRAINING-SECRET-MARKER-233", "spaceKey="} {
		assert.NotContains(t, logs, value)
	}
}

func effectiveAccess(t *testing.T, e gitLabTestEnv) {
	t.Helper()
	in := e.target.CheckAccess
	linkConfluenceUser(t, e)
	access := confluenceAccess(t, e, *in)
	require.Len(t, access.Decisions, 2)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionAllowed, access.Decisions[0].Decision)
	assert.Equal(t, adaptersdk.AccessDecisionDecisionDenied, access.Decisions[1].Decision)
}

func confluenceManifest(t *testing.T, e gitLabTestEnv) map[string]adaptersdk.ManifestItem {
	t.Helper()
	in := e.target.Manifest
	out := map[string]adaptersdk.ManifestItem{}
	for range 3 {
		status, body := e.call(t, http.MethodPost, "manifest", in)
		require.Equal(t, http.StatusOK, status, string(body))
		var m adaptersdk.ManifestPage
		require.NoError(t, json.Unmarshal(body, &m))
		for _, item := range m.Items {
			require.NotNil(t, item.Version)
			require.NotNil(t, item.UpdatedAt)
			require.NotContains(t, out, item.NativeId)
			out[item.NativeId] = item
		}
		if m.NextCursor == nil {
			return out
		}
		in.Cursor = m.NextCursor
	}
	t.Fatal("manifest did not terminate")
	return nil
}

func confluenceFetch(t *testing.T, e gitLabTestEnv) map[string]envelope.DocumentV1 {
	t.Helper()
	in := e.target.Fetch
	out := map[string]envelope.DocumentV1{}
	for range 4 {
		status, body := e.call(t, http.MethodPost, "fetch", in)
		require.Equal(t, http.StatusOK, status, string(body))
		res := envelope.CheckPage(bytes.NewReader(body), envelope.DefaultLimits)
		require.Nil(t, res.Envelope)
		p, err := envelope.ReadCleaned(bytes.NewReader(body), envelope.DefaultLimits)
		require.NoError(t, err)
		for _, row := range res.Records {
			require.Nil(t, row.Rejection)
			rec, found, err := p.Record(row.No)
			require.True(t, found)
			require.NoError(t, err)
			var d envelope.DocumentV1
			require.NoError(t, json.Unmarshal(rec.Payload, &d))
			require.Equal(t, &d.VersionRef, rec.SourceRevision)
			key := rec.NativeId + "/" + d.VersionRef
			require.NotContains(t, out, key)
			out[key] = d
		}
		checkConfluenceFiles(t, body, len(res.Records))
		if p.Manifest.Selection.End {
			return out
		}
		cursor := p.Manifest.Selection.NextCursor
		require.NotNil(t, cursor)
		in.Cursor = &adaptersdk.Cursor{ModifiedAt: cursor.ModifiedAt, NativeId: cursor.NativeId}
	}
	t.Fatal("fetch did not terminate")
	return nil
}

func checkConfluenceFiles(t *testing.T, body []byte, records int) {
	t.Helper()
	z, err := gzip.NewReader(bytes.NewReader(body))
	require.NoError(t, err)
	defer z.Close()
	reader := tar.NewReader(z)
	n := 0
	for {
		h, err := reader.Next()
		if err == io.EOF {
			break
		}
		require.NoError(t, err)
		if strings.HasPrefix(h.Name, "files/") {
			n++
			data, err := io.ReadAll(reader)
			require.NoError(t, err)
			assert.Equal(t, _confluenceText, string(data))
		}
	}
	require.Equal(t, min(records, 2), n)
}

func TestConfluenceDCFailures(t *testing.T) {
	t.Parallel()
	e, f := newConfluenceTestEnv(t)
	for _, tt := range []struct {
		source int32
		status int
		code   adaptersdk.AdapterErrorCode
	}{
		{401, 403, adaptersdk.AdapterErrorCodeAuth},
		{403, 403, adaptersdk.AdapterErrorCodePermissionMissing},
		{429, 429, adaptersdk.AdapterErrorCodeRateLimited},
		{500, 503, adaptersdk.AdapterErrorCodeUnavailable},
		{-1, 503, adaptersdk.AdapterErrorCodeUnavailable},
		{-2, 504, adaptersdk.AdapterErrorCodeTimeout},
	} {
		t.Run(string(tt.code)+"/"+strconv.Itoa(int(tt.source)), func(t *testing.T) {
			e.probe(t)
			f.failure.Store(tt.source)
			defer f.failure.Store(0)
			status, body := e.call(t, http.MethodPost, "fetch", e.target.Fetch)
			require.Equal(t, tt.status, status, string(body))
			var failure adaptersdk.AdapterError
			require.NoError(t, json.Unmarshal(body, &failure))
			assert.Equal(t, tt.code, failure.Code)
			if tt.source == 429 {
				require.NotNil(t, failure.RetryAt)
				assert.WithinDuration(t, time.Now().Add(time.Minute), *failure.RetryAt, 2*time.Second)
			}
		})
	}
	t.Run("without incoming OAuth", func(t *testing.T) {
		secret := strings.Replace(e.target.Secret, `"oauth2_incoming":true`, `"oauth2_incoming":false`, 1)
		status, body := e.call(t, http.MethodPut, "credentials", adaptersdk.CredentialsInput{Purpose: adaptersdk.CredentialsInputPurposeCollect, Secret: &secret})
		require.Equal(t, http.StatusNoContent, status, string(body))
		status, body = e.call(t, http.MethodPost, "probe", e.target.Probe)
		require.Equal(t, http.StatusUnprocessableEntity, status, string(body))
		assert.Contains(t, string(body), "incoming OAuth 2.0")
	})
}

func TestConfluenceDCIngestsPageEditAndReplays(t *testing.T) {
	t.Parallel()
	adapter, fixture := newConfluenceTestEnv(t)
	probe := adapter.probe(t)
	core := newNormalizeEnv(t)
	conn, scope := core.sourceScope(t, entity.ProviderConfluenceDC, probe.InstanceKey, entity.ScopeWikiSpace, _confluenceSpace)

	collect := func(t *testing.T, from *adaptersdk.Cursor) *adaptersdk.Cursor {
		t.Helper()
		in := adapter.target.Fetch
		in.Cursor = from
		for range 5 {
			status, body := adapter.call(t, http.MethodPost, "fetch", in)
			require.Equal(t, http.StatusOK, status)
			page, err := envelope.ReadCleaned(bytes.NewReader(body), envelope.DefaultLimits)
			require.NoError(t, err)
			sel := page.Manifest.Selection
			if sel.End {
				core.drain(t)
				return in.Cursor
			}
			rc := core.page(t, conn, scope, body)
			require.Contains(t, []entity.ReceiptStatus{entity.ReceiptAccepted, entity.ReceiptDuplicate}, rc.Status)
			if fixture.revisedPage.Load() && rc.Status == entity.ReceiptAccepted {
				core.assertCleanObjects(t, rc)
			}
			require.NotNil(t, sel.NextCursor)
			in.Cursor = &adaptersdk.Cursor{ModifiedAt: sel.NextCursor.ModifiedAt, NativeId: sel.NextCursor.NativeId}
		}
		t.Fatal("document collection did not terminate")
		return nil
	}
	versions := func(t *testing.T, want []string) {
		t.Helper()
		var got []string
		require.NoError(t, core.owner.QueryRow(t.Context(), `
			SELECT array_agg(page_native_id || '/' || version_ref)
			FROM normalize.document_version WHERE organization_id=$1 AND doc_format='confluence'
		`, core.orgID).Scan(&got))
		require.ElementsMatch(t, want, got)
	}
	after := []string{"101/1", "101/2", "101/3", "102/1", "103/1", "104/1", "104/2"}
	before := after[:len(after)-1]
	var cursor *adaptersdk.Cursor
	t.Run("backfill", func(t *testing.T) {
		cursor = collect(t, nil)
		require.NotNil(t, cursor)
		require.Equal(t, "104", cursor.NativeId)
		versions(t, before)
	})
	fixture.revisedPage.Store(true)
	t.Run("page edit", func(t *testing.T) {
		collect(t, cursor)
		versions(t, after)
		require.Equal(t, new("2"), confluenceManifest(t, adapter.gitLabTestEnv)["104"].Version)
	})
	t.Run("three replays", func(t *testing.T) {
		for range 3 {
			collect(t, cursor)
			versions(t, after)
		}
		assertRedacted(t, []byte(adapter.logs.String()))
	})
}
