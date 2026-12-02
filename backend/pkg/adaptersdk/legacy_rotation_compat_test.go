package adaptersdk_test

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

// Exercise the actual v1 adapter through the same HTTP read that a rollback would perform.
// A second PostgreSQL database models the core selector. Generation slots are test data.
func TestAstraCredentialReaderCompatibility(t *testing.T) {
	adapterDB := newAdapterDB(t)
	store := adaptersdk.NewStore(adapterDB.pool(t, adapterDB.app()), keyring(t, masterKey(t, 1)))
	cfgDB := newAdapterDB(t)
	core := cfgDB.pool(t, cfgDB.owner())
	ctx := t.Context()
	_, err := core.Exec(ctx, `CREATE TABLE adapter.fixture_selection (connection_id uuid PRIMARY KEY, selected uuid NOT NULL)`)
	require.NoError(t, err)
	var value atomic.Value
	var hits atomic.Int64
	src := &fakeSource{probe: func(ctx context.Context, call adaptersdk.Call, _ adaptersdk.ProbeInput) (adaptersdk.ProbeResult, error) {
		current, err := call.Credential(ctx, adaptersdk.CredentialsInputPurposeCollect)
		if err != nil {
			return adaptersdk.ProbeResult{}, err
		}
		value.Store(current)
		hits.Add(1)
		return adaptersdk.ProbeResult{}, nil
	}}
	h := newHarness(t, store, src)
	old, newer := uuid.New(), uuid.New()
	put := func(id uuid.UUID, v string) {
		handle := *h
		handle.conn = id
		require.Equal(t, http.StatusNoContent, handle.putSecret("collect", v).StatusCode)
	}
	const a, b = "A-placeholder", "B-placeholder"
	put(h.conn, a)
	put(old, a)
	put(newer, b)
	_, err = core.Exec(ctx, `INSERT INTO adapter.fixture_selection VALUES ($1,$2)`, h.conn, old)
	require.NoError(t, err)
	selected := func() uuid.UUID {
		var got uuid.UUID
		require.NoError(t, core.QueryRow(ctx, `SELECT selected FROM adapter.fixture_selection WHERE connection_id=$1`, h.conn).Scan(&got))
		return got
	}
	read := func(slot uuid.UUID, edit ...func(*http.Request)) int {
		handle := *h
		handle.conn = slot
		resp, _ := handle.call(http.MethodPost, "/probe", map[string]any{"base_url": "https://fixture.invalid", "scopes": []any{}}, edit...)
		return resp.StatusCode
	}
	// The optional proposed header alone changes neither routing nor credential lookup in v1.
	status := read(h.conn, func(req *http.Request) { req.Header.Set("X-Craftpulse-Credential-Generation", newer.String()) })
	require.Equal(t, 200, status)
	require.Equal(t, a, value.Load())
	previousHits := hits.Load()
	distinct := read(h.conn, func(req *http.Request) {
		req.URL.Path = "/v1/credential-generations/" + newer.String() + req.URL.Path[len("/v1"):]
	})
	require.Equal(t, 404, distinct)
	require.Equal(t, previousHits, hits.Load())
	// The two workers are the legacy reader and a modeled reader selecting an isolated set first.
	selectTx := func(commit bool) {
		tx, err := core.Begin(ctx)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `UPDATE adapter.fixture_selection SET selected=$1 WHERE connection_id=$2`, newer, h.conn)
		require.NoError(t, err)
		if commit {
			require.NoError(t, tx.Commit(ctx))
		} else {
			require.NoError(t, tx.Rollback(ctx))
		}
	}
	put(h.conn, b)
	selectTx(false)
	require.Equal(t, 200, read(selected()))
	require.Equal(t, a, value.Load())
	require.Equal(t, 200, read(h.conn))
	require.Equal(t, b, value.Load())
	put(h.conn, a)
	selectTx(true)
	require.Equal(t, 200, read(selected()))
	require.Equal(t, b, value.Load())
	require.Equal(t, 200, read(h.conn))
	require.Equal(t, a, value.Load())
	// The assertions above are independent of evidence export.
	if os.Getenv("ASTRA_RUN_DIR") == "" {
		return
	}
	result := map[string]any{"tested_sha": os.Getenv("ASTRA_CANDIDATE_SHA"), "v1_probe_with_optional_generation_header": map[string]any{"http": status, "selected": "legacy"}, "v1_probe_on_distinct_generation_path": map[string]any{"http": distinct, "source_calls": 0}, "legacy_mirror_before_core_rollback": map[string]any{"committed_core_reader": "A", "actual_v1_probe": "B"}, "legacy_mirror_after_core_commit_before_copy": map[string]any{"committed_core_reader": "B", "actual_v1_probe": "A"}, "fixture": "Two isolated PostgreSQL databases, actual v1 SDK and HTTP Probe; proposed selector and set slots modeled with deterministic fixture records; no deployed feature."}
	raw, err := json.MarshalIndent(result, "", "  ")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(os.Getenv("ASTRA_RUN_DIR"), "legacy-routing.json"), raw, 0o600))
}
