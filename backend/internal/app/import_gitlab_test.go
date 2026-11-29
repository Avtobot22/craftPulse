package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type gitLabImportFixture struct {
	pages    [][]byte
	manifest envelope.Manifest
	records  []*envelope.Record
}

func recordedImportPages(t *testing.T, adapter gitLabTestEnv) gitLabImportFixture {
	t.Helper()
	adapter.probe(t)
	in := adapter.target.Fetch
	var f gitLabImportFixture
	for range 10 {
		status, body := adapter.call(t, http.MethodPost, "fetch", in)
		require.Equal(t, http.StatusOK, status, string(body))
		result := envelope.CheckPage(bytes.NewReader(body), envelope.DefaultLimits)
		require.Nil(t, result.Envelope)
		pkg, err := envelope.ReadCleaned(bytes.NewReader(body), envelope.DefaultLimits)
		require.NoError(t, err)
		if len(f.pages) == 0 {
			f.manifest = *pkg.Manifest
			// The demo builder preserves source coordinates and marks the fallback export partial.
			f.manifest.Producer = envelope.Producer{Name: "craftpulse-demo-import", Version: "1"}
			f.manifest.Completeness = envelope.ManifestCompletenessPartial
			f.manifest.Selection = envelope.Selection{End: true, Truncated: []envelope.TruncatedHistory{}}
		}
		f.pages = append(f.pages, body)
		f.manifest.Selection.Truncated = append(f.manifest.Selection.Truncated, pkg.Manifest.Selection.Truncated...)
		for _, row := range result.Records {
			require.Nil(t, row.Rejection)
			if row.Kind == "report_file" {
				continue
			}
			rec, ok, err := pkg.Record(row.No)
			require.NoError(t, err)
			require.True(t, ok)
			f.records = append(f.records, rec)
		}
		if pkg.Manifest.Selection.End {
			return f
		}
		next := pkg.Manifest.Selection.NextCursor
		require.NotNil(t, next)
		in.Cursor = &adaptersdk.Cursor{NativeId: next.NativeId, ModifiedAt: next.ModifiedAt}
	}
	t.Fatal("fixture pagination did not finish")
	return f
}

func syncGitLabImportFixture(t *testing.T, e *ciEnv, f *gitLabImportFixture) (entity.ID, entity.Receipt) {
	t.Helper()
	source, native := f.manifest.Source.InstanceKey, f.manifest.Area.NativeId
	e.bindCISource(t, e.project, entity.ProviderGitLab, source, entity.ScopeRepository, native)
	var conn, scope uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `
		SELECT s.connection_id, s.id FROM connect.connection_scope s
		JOIN connect.source_instance i ON i.id = s.instance_id
		WHERE s.native_scope_id = $1 AND i.instance_key = $2`, native, source).Scan(&conn, &scope))
	var first entity.Receipt
	for i, page := range f.pages {
		rc := e.page(t, entity.ID(conn), entity.ID(scope), page)
		require.Equal(t, entity.ReceiptAccepted, rc.Status)
		if i == 0 {
			first = rc
		}
	}
	require.NotNil(t, first.SourceInstanceID)
	return *first.SourceInstanceID, first
}

func gitLabFactForm(project entity.ID, m *envelope.Manifest) map[string]string {
	return map[string]string{
		"schema_id": string(m.SchemaId), "schema_version": m.SchemaVersion,
		"source_provider": string(m.Source.Provider), "source_instance_key": m.Source.InstanceKey,
		"project_id": project.String(),
	}
}

func importGitLabFacts(t *testing.T, e *ciEnv, m *envelope.Manifest, media string, data []byte) entity.Receipt {
	t.Helper()
	response := e.upload(t, e.adminBrowser, gitLabFactForm(e.project, m), media, data)
	require.Equal(t, http.StatusAccepted, response.Code, response.Body.String())
	a := decode[acceptedBody](t, response)
	if a.Status == string(entity.ReceiptQuarantined) {
		require.NoError(t, e.uc.ProcessPackage(t.Context(), e.orgID, entity.ID(a.ReceiptID)))
	}
	rc := e.receipt(t, entity.ID(a.ReceiptID))
	require.Equal(t, entity.ChannelImport, rc.Channel)
	return rc
}

func gitLabReceiptBody(t *testing.T, e *ciEnv, id entity.ID) receiptBody {
	t.Helper()
	rc := e.do(t, e.adminBrowser, http.MethodGet, "/api/v1/receipts/"+id.String(), nil)
	require.Equal(t, http.StatusOK, rc.Code, rc.Body.String())
	return decode[receiptBody](t, rc)
}

func gitLabFactRows(t *testing.T, e *ciEnv, instance entity.ID, query string) []string {
	t.Helper()
	rows, err := e.owner.Query(t.Context(), query, uuid.UUID(instance))
	require.NoError(t, err)
	values, err := pgx.CollectRows(rows, pgx.RowTo[string])
	require.NoError(t, err)
	require.NotEmpty(t, values)
	return values
}

const (
	_gitLabIdentities = `
		SELECT jsonb_build_array(i.provider, i.instance_key, o.object_kind, o.native_ns, o.native_id)::text
		FROM normalize.source_object o JOIN connect.source_instance i ON i.id = o.instance_id
		WHERE o.instance_id = $1 AND o.object_kind IN ('merge_request', 'ci_run', 'ci_attempt')
		ORDER BY o.object_kind, o.native_ns, o.native_id`
	_gitLabRuns = `
		SELECT jsonb_build_array(o.native_id, r.native_id, r.object_kind, v.sha, v.outcome, v.attempt_history)::text
		FROM normalize.ci_run_version v JOIN normalize.source_object o ON o.id = v.run_id
		JOIN normalize.source_object r ON r.id = v.area_id
		WHERE o.instance_id = $1 AND v.superseded_seq IS NULL ORDER BY o.native_id`
	_gitLabAttempts = `
		SELECT jsonb_build_array(o.native_id, r.native_id, v.job_key, encode(v.config_fingerprint, 'hex'),
			v.attempt_no, v.outcome, v.duration_s, v.allow_failure)::text
		FROM normalize.ci_attempt_version v JOIN normalize.source_object o ON o.id = v.attempt_id
		JOIN normalize.source_object r ON r.id = v.run_id
		WHERE o.instance_id = $1 AND v.superseded_seq IS NULL ORDER BY o.native_id`
)

func TestImports_GitLabFactsMatchAdapter(t *testing.T) {
	t.Parallel()
	mrAdapter := newGitLabTestEnv(t)
	mrAdapter.target.Fetch.ObjectKeys = []adaptersdk.ObjectKey{{ObjectKind: adaptersdk.ObjectKeyObjectKindMergeRequest, NativeId: "10"}}
	mr := recordedImportPages(t, mrAdapter)

	body, err := os.ReadFile("testdata/gitlab-ci/stand.json")
	require.NoError(t, err)
	var recorded gitLabRecordedSource
	require.NoError(t, json.Unmarshal(body, &recorded))
	ciAdapter := newGitLabCIEnv(t, &recorded)
	scope := adaptersdk.ScopeRef{Kind: adaptersdk.ScopeRefKindRepository, NativeScopeId: "1"}
	ciAdapter.target.Probe.Scopes, ciAdapter.target.Fetch.Scope = []adaptersdk.ScopeRef{scope}, scope
	for _, id := range []string{"4", "6", "7", "8"} {
		ciAdapter.target.Fetch.ObjectKeys = append(ciAdapter.target.Fetch.ObjectKeys,
			adaptersdk.ObjectKey{ObjectKind: adaptersdk.ObjectKeyObjectKindCiRun, NativeId: id})
	}
	ci := recordedImportPages(t, ciAdapter)

	api, imports := newCIEnv(t), newCIEnv(t)
	apiFacts, importFacts := reportNormalization(t, api.ingestEnv), reportNormalization(t, imports.ingestEnv)
	for _, fixture := range []*gitLabImportFixture{&mr, &ci} {
		testGitLabImportAndReplay(t, api, imports, fixture)
	}
	apiFacts.drain(t)
	importFacts.drain(t)
	instance := gitLabInstanceID(t, api, mr.manifest.Source.InstanceKey)
	importInstance := gitLabInstanceID(t, imports, mr.manifest.Source.InstanceKey)
	for _, query := range []string{_gitLabIdentities, _gitLabRuns, _gitLabAttempts} {
		assert.Equal(t, gitLabFactRows(t, api, instance, query), gitLabFactRows(t, imports, importInstance, query))
	}
	assert.Positive(t, importFacts.n(t, "SELECT count(*) FROM normalize.mr_revision"))
	assert.Positive(t, importFacts.n(t, "SELECT count(*) FROM normalize.mr_event"))
	assert.Zero(t, importFacts.n(t, `SELECT count(*) FROM (
		SELECT observed_via FROM normalize.mr_event
		UNION ALL SELECT observed_via FROM normalize.ci_run_version
		UNION ALL SELECT observed_via FROM normalize.ci_attempt_version
	) facts WHERE observed_via IS DISTINCT FROM 'import'`))

	testGitLabImportProjectScope(t, api, apiFacts, &mr, &ci)
	testGitLabImportScopeRechecked(t, api, apiFacts, &mr)
	testGitLabImportConflict(t, api, apiFacts, &mr)
	testGitLabImportIsolation(t, api, apiFacts, instance, &mr, &ci)
	testGitLabJSONImport(t, api, apiFacts, &ci)
}

func testGitLabImportAndReplay(t *testing.T, api, imports *ciEnv, f *gitLabImportFixture) {
	t.Helper()
	instance, syncReceipt := syncGitLabImportFixture(t, api, f)
	data := pack(t, &f.manifest, f.records...)
	first := importGitLabFacts(t, imports, &f.manifest, "application/gzip", data)
	require.Equal(t, entity.ReceiptAccepted, first.Status)
	firstBody := gitLabReceiptBody(t, imports, first.ID)
	assert.Positive(t, firstBody.AcceptedCount)
	assert.Equal(t, len(f.records), firstBody.AcceptedCount+firstBody.ReplayCount)
	assert.Zero(t, firstBody.ConflictCount)
	var stored envelope.Manifest
	require.NoError(t, json.Unmarshal(first.Manifest, &stored))
	assert.Equal(t, f.manifest.Area, stored.Area)
	assert.Equal(t, f.manifest.Period, stored.Period)
	assert.Equal(t, f.manifest.Selection, stored.Selection)
	assert.Equal(t, f.manifest.Completeness, stored.Completeness)

	repeat := importGitLabFacts(t, api, &f.manifest, "application/octet-stream", data)
	require.Equal(t, entity.ReceiptAccepted, repeat.Status)
	require.Equal(t, &instance, repeat.SourceInstanceID)
	body := gitLabReceiptBody(t, api, repeat.ID)
	assert.Equal(t, len(f.records), body.ReplayCount)
	assert.Zero(t, body.AcceptedCount)
	assert.Zero(t, body.ConflictCount)
	records := api.records(t, repeat.ID)
	for i := range records {
		assert.Equal(t, entity.RecordReplay, records[i].Outcome)
		require.NotNil(t, records[i].FirstReceiptID)
	}
	if f.manifest.SchemaId == envelope.ManifestSchemaIdMergeRequests {
		reused := importGitLabFacts(t, api, &f.manifest, "application/gzip", f.pages[0])
		assert.Equal(t, entity.ReceiptAccepted, reused.Status, "same archive as sync still reaches the import journal")
		assert.Equal(t, syncReceipt.RecordCount, gitLabReceiptBody(t, api, reused.ID).ReplayCount)
		records := api.records(t, reused.ID)
		for i := range records {
			assert.Equal(t, entity.RecordReplay, records[i].Outcome)
			assert.Equal(t, &syncReceipt.ID, records[i].FirstReceiptID)
		}
		duplicate := importGitLabFacts(t, api, &f.manifest, "application/gzip", f.pages[0])
		assert.Equal(t, entity.ReceiptDuplicate, duplicate.Status)
		assert.Equal(t, &reused.ID, duplicate.DuplicateOf)
		upload := api.uploadCI(t, api.token.Value, data)
		require.Equal(t, http.StatusAccepted, upload.Code, upload.Body.String())
		id := entity.ID(decode[acceptedBody](t, upload).ReceiptID)
		require.NoError(t, api.uc.ProcessPackage(t.Context(), api.orgID, id))
		rc := api.receipt(t, id)
		assert.Equal(t, entity.ReceiptPartial, rc.Status)
		assert.Zero(t, rc.AcceptedCount)
		records = api.records(t, id)
		for i := range records {
			assert.Equal(t, entity.RecordOutsideChannel, records[i].ReasonCode)
		}
	}
}

func gitLabInstanceID(t *testing.T, e *ciEnv, key string) entity.ID {
	t.Helper()
	var instance uuid.UUID
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM connect.source_instance
		WHERE organization_id = $1 AND provider = 'gitlab' AND instance_key = $2`, uuid.UUID(e.orgID), key).Scan(&instance))
	return entity.ID(instance)
}

func testGitLabImportProjectScope(t *testing.T, e *ciEnv, norm *normalizeEnv, fixtures ...*gitLabImportFixture) {
	t.Helper()
	project := e.tokenProject(t, e.orgID)
	lead := newBrowser()
	require.Equal(t, http.StatusFound, e.login(t, lead, _otherSub).Code)
	_, err := e.owner.Exec(t.Context(), `INSERT INTO org.role_assignment
		(organization_id, user_id, role, project_id, assigned_by, assigned_at)
		VALUES ($1, $2, 'tech_lead', $3, $2, now())`, uuid.UUID(e.orgID), e.userID(t, e.orgID, _otherSub), project)
	require.NoError(t, err)

	sources := map[string]bool{}
	const ownRepo = "42001"
	for _, f := range fixtures {
		form := gitLabFactForm(entity.ID(project), &f.manifest)
		archive := pack(t, &f.manifest, f.records...)
		records, err := json.Marshal(f.records)
		require.NoError(t, err)
		assertGitLabImportOutsideScope(t, e, lead, form, "application/gzip", archive)
		assertGitLabImportOutsideScope(t, e, lead, form, "application/json", records)

		ownArea := f.manifest
		ownArea.Area.NativeId = ownRepo
		source := ownArea.Source.InstanceKey
		if !sources[source] {
			e.bindCISource(t, entity.ID(project), entity.ProviderGitLab, source, entity.ScopeRepository, ownRepo)
			sources[source] = true
		}
		var children []*envelope.Record
		for _, r := range f.records {
			if r.RecordKind == "mr_revision" || r.RecordKind == "ci_attempt" {
				children = append(children, r)
			}
		}
		require.NotEmpty(t, children)
		assertGitLabImportOutsideScope(t, e, lead, form, "application/gzip", pack(t, &ownArea, children...))
	}
	assert.Zero(t, norm.drain(t))
}

func assertGitLabImportOutsideScope(t *testing.T, e *ciEnv, lead *browser, form map[string]string, media string, data []byte) {
	t.Helper()
	response := e.upload(t, lead, form, media, data)
	require.Equal(t, http.StatusAccepted, response.Code, response.Body.String())
	result := decode[acceptedBody](t, response)
	assert.Equal(t, string(entity.ReceiptRejected), result.Status)
	assertGitLabReceiptOutsideScope(t, e, entity.ID(result.ReceiptID))
}

func assertGitLabReceiptOutsideScope(t *testing.T, e *ciEnv, id entity.ID) {
	t.Helper()
	rc := e.receipt(t, id)
	assert.Equal(t, entity.ReceiptRejected, rc.Status)
	assert.Equal(t, entity.PackageOutsideScope, rc.ReasonCode)
	assert.Empty(t, e.records(t, rc.ID))
}

func testGitLabImportScopeRechecked(t *testing.T, e *ciEnv, norm *normalizeEnv, f *gitLabImportFixture) {
	t.Helper()
	m := f.manifest
	m.Producer.Version = "2"
	response := e.upload(t, e.adminBrowser, gitLabFactForm(e.project, &m), "application/gzip", pack(t, &m, f.records...))
	require.Equal(t, http.StatusAccepted, response.Code, response.Body.String())
	result := decode[acceptedBody](t, response)
	require.Equal(t, string(entity.ReceiptQuarantined), result.Status)

	var area uuid.UUID
	inst := gitLabInstanceID(t, e, m.Source.InstanceKey)
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id FROM normalize.source_object
		WHERE organization_id = $1 AND instance_id = $2 AND object_kind = 'repository' AND native_id = $3 AND native_ns = ''`,
		uuid.UUID(e.orgID), uuid.UUID(inst), m.Area.NativeId).Scan(&area))
	other := e.tokenProject(t, e.orgID)
	move := func(to, from uuid.UUID) {
		tag, err := e.owner.Exec(t.Context(), `UPDATE org.project_area SET project_id = $1
			WHERE organization_id = $2 AND area_id = $3 AND project_id = $4`, to, uuid.UUID(e.orgID), area, from)
		require.NoError(t, err)
		require.EqualValues(t, 1, tag.RowsAffected())
	}
	move(other, uuid.UUID(e.project))
	id := entity.ID(result.ReceiptID)
	err := e.uc.ProcessPackage(t.Context(), e.orgID, id)
	move(uuid.UUID(e.project), other)
	require.NoError(t, err)
	assertGitLabReceiptOutsideScope(t, e, id)
	assert.Zero(t, norm.drain(t))
}

func testGitLabImportConflict(t *testing.T, e *ciEnv, norm *normalizeEnv, f *gitLabImportFixture) {
	t.Helper()
	var changed envelope.Record
	for _, record := range f.records {
		if record.RecordKind == "merge_request" {
			changed = *record
			break
		}
	}
	require.NotEmpty(t, changed.NativeId)
	if changed.SourceRevision == nil || *changed.SourceRevision == "" {
		hash, err := envelope.ContentHash(&changed)
		require.NoError(t, err)
		changed.SourceRevision = &hash
	}
	var payload envelope.MergeRequestV1
	require.NoError(t, json.Unmarshal(changed.Payload, &payload))
	payload.Title = ptr("Different content, same source revision")
	var err error
	changed.Payload, err = json.Marshal(payload)
	require.NoError(t, err)
	data := pack(t, &f.manifest, &changed)
	rc := importGitLabFacts(t, e, &f.manifest, "application/gzip", data)
	require.Equal(t, entity.ReceiptAccepted, rc.Status)
	body := gitLabReceiptBody(t, e, rc.ID)
	assert.Equal(t, 1, body.ConflictCount)
	assert.Zero(t, body.AcceptedCount)
	journal := e.records(t, rc.ID)
	require.Len(t, journal, 1)
	assert.Equal(t, entity.RecordConflict, journal[0].Outcome)
	var count int
	require.NoError(t, e.owner.QueryRow(t.Context(), "SELECT count(*) FROM ingest.conflict WHERE receipt_id = $1", uuid.UUID(rc.ID)).Scan(&count))
	assert.Equal(t, 1, count)
	assert.Zero(t, norm.drain(t))

	other := f.manifest
	other.Source.InstanceKey = "https://separate.example.test"
	form := gitLabFactForm(e.project, &other)
	mismatch := e.upload(t, e.adminBrowser, form, "application/gzip", data)
	assert.Equal(t, http.StatusUnprocessableEntity, mismatch.Code, mismatch.Body.String())
}

func testGitLabImportIsolation(t *testing.T, e *ciEnv, norm *normalizeEnv, instance entity.ID, mr, ci *gitLabImportFixture) {
	t.Helper()
	before := gitLabFactRows(t, e, instance, _gitLabIdentities)
	const otherKey = "https://separate.example.test"
	var isolated entity.ID
	for _, fixture := range []*gitLabImportFixture{mr, ci} {
		other := fixture.manifest
		other.Source.InstanceKey = otherKey
		if other.SchemaId == envelope.ManifestSchemaIdCiRuns {
			other.Area.Kind = envelope.AreaRefKindCiProject
			other.Selection.Truncated = []envelope.TruncatedHistory{{RecordKind: "ci_run", NativeId: "7"}}
		}
		rc := importGitLabFacts(t, e, &other, "application/gzip", pack(t, &other, fixture.records...))
		require.Equal(t, entity.ReceiptAccepted, rc.Status)
		require.NotNil(t, rc.SourceInstanceID)
		assert.NotEqual(t, instance, *rc.SourceInstanceID)
		isolated = *rc.SourceInstanceID
	}
	norm.drain(t)
	assert.Equal(t, before, gitLabFactRows(t, e, instance, _gitLabIdentities))
	isolatedKeys := gitLabFactRows(t, e, isolated, _gitLabIdentities)
	require.Len(t, isolatedKeys, len(before))
	for _, tuple := range isolatedKeys {
		assert.Contains(t, tuple, otherKey)
	}
	assert.Equal(t, gitLabFactRows(t, e, instance, _gitLabAttempts), gitLabFactRows(t, e, isolated, _gitLabAttempts))
	assert.Equal(t, 1, norm.n(t, `SELECT count(*) FROM normalize.ci_run_version v
		JOIN normalize.source_object run ON run.id = v.run_id JOIN normalize.source_object area ON area.id = v.area_id
		WHERE run.instance_id = $1 AND run.native_id = '7' AND v.attempt_history = 'truncated' AND area.object_kind = 'repository'`, uuid.UUID(isolated)))
}

func testGitLabJSONImport(t *testing.T, e *ciEnv, norm *normalizeEnv, f *gitLabImportFixture) {
	t.Helper()
	m := f.manifest
	m.Source.InstanceKey = "https://json-import.example.test"
	data, err := json.Marshal(f.records)
	require.NoError(t, err)
	rc := importGitLabFacts(t, e, &m, "application/json", data)
	require.Equal(t, entity.ReceiptAccepted, rc.Status)
	require.NotNil(t, rc.SourceInstanceID)
	norm.drain(t)
	instance := gitLabInstanceID(t, e, f.manifest.Source.InstanceKey)
	assert.Equal(t, gitLabFactRows(t, e, instance, _gitLabRuns), gitLabFactRows(t, e, *rc.SourceInstanceID, _gitLabRuns))
	assert.Equal(t, gitLabFactRows(t, e, instance, _gitLabAttempts), gitLabFactRows(t, e, *rc.SourceInstanceID, _gitLabAttempts))
}
