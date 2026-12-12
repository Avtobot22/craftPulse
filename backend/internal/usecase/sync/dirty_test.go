package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type dirtySource struct {
	Connect
	pages   []envelope.Selection
	fetches []entity.FetchInput
}

func (s *dirtySource) Fetch(_ context.Context, _, _ entity.ID, in entity.FetchInput) (io.ReadCloser, error) {
	index := len(s.fetches)
	s.fetches = append(s.fetches, in)
	selection := s.pages[index]
	if in.Cursor != nil {
		selection.Cursor = &envelope.Cursor{ModifiedAt: in.Cursor.ModifiedAt, NativeId: in.Cursor.NativeID}
	}
	body, err := json.Marshal(envelope.Manifest{
		SchemaId: envelope.ManifestSchemaId(in.SchemaID), Selection: selection,
		Area: envelope.AreaRef{Kind: envelope.AreaRefKind(in.Scope.Kind), NativeId: in.Scope.NativeScopeID},
	})
	return io.NopCloser(bytes.NewReader(body)), err
}

type dirtyIntake struct{ Ingest }

func (dirtyIntake) PreparePage(_ context.Context, _, _, _ entity.ID, r io.Reader) (*entity.PreparedPackage, error) {
	body, err := io.ReadAll(r)
	return &entity.PreparedPackage{
		Receipt: entity.Receipt{Status: entity.ReceiptAccepted, Manifest: body},
	}, err
}

type dirtyLease struct {
	repo.SyncRepo
	leases int
}

func (l *dirtyLease) AcquireLease(context.Context, entity.ID, entity.ID, string, bool, time.Time, time.Time) (bool, error) {
	l.leases++
	return true, nil
}

func TestDirtyReadFollowsTargetPages(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 11, 21, 0, 0, 0, 0, time.UTC)
	next := &envelope.Cursor{NativeId: "10005/100", ModifiedAt: at}
	source := &dirtySource{pages: []envelope.Selection{
		{End: true}, {NextCursor: next}, {End: true},
	}}
	lease := &dirtyLease{}
	u := New(Deps{Connect: source, Ingest: dirtyIntake{}, Repo: lease, Tx: collectionTx{}, Clock: clock.NewManual(at)})
	key := entity.ObjectKey{ObjectKind: "task", NativeID: "10005"}
	group := dirtyGroup{
		scope:    &entity.ConnectionScope{Kind: entity.ScopeTrackerProject, NativeScopeID: "10000"},
		dataKind: "tasks", keys: []entity.DirtyKey{{Object: key}},
	}
	pages, f, err := u.readGroup(t.Context(), entity.SyncDirtyJob{}, "dirty", group)
	require.NoError(t, err)
	require.Nil(t, f)
	require.Len(t, pages, 3)
	require.Len(t, source.fetches, 3)
	assert.Equal(t, "tasks", source.fetches[0].SchemaID)
	assert.Equal(t, "task_events", source.fetches[1].SchemaID)
	assert.Nil(t, source.fetches[1].Cursor)
	assert.Equal(t, sourceCursor(next), source.fetches[2].Cursor)
	assert.Equal(t, []entity.ObjectKey{key}, source.fetches[2].ObjectKeys)
	assert.Equal(t, 3, lease.leases)
	for _, page := range pages {
		assert.Equal(t, entity.ViaReconcile, page.ObservedVia)
	}
}

func TestDirtyReadRejectsNonAdvancingPage(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 11, 21, 0, 0, 0, 0, time.UTC)
	cursor := &envelope.Cursor{NativeId: "1", ModifiedAt: at}
	for _, tc := range []struct {
		name      string
		selection envelope.Selection
	}{
		{name: "missing cursor"},
		{name: "terminal page with cursor", selection: envelope.Selection{End: true, NextCursor: cursor}},
		{name: "same cursor", selection: envelope.Selection{NextCursor: cursor}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			source := &dirtySource{pages: []envelope.Selection{{NextCursor: cursor}, tc.selection}}
			u := New(Deps{Connect: source, Ingest: dirtyIntake{}, Repo: &dirtyLease{}, Tx: collectionTx{}, Clock: clock.NewManual(at)})
			g := dirtyGroup{scope: &entity.ConnectionScope{}, dataKind: "tasks", keys: []entity.DirtyKey{{}}}
			pages, f, err := u.readGroup(t.Context(), entity.SyncDirtyJob{}, "dirty", g)
			require.NoError(t, err)
			require.NotNil(t, f)
			assert.Equal(t, "invalid_response", f.code)
			assert.Empty(t, pages)
			assert.Len(t, source.fetches, 2)
		})
	}
}

func TestDirtyKeysForRunBoundsBuiltinJiraHistoryReads(t *testing.T) {
	t.Parallel()
	keys := make([]entity.DirtyKey, _dirtyBatch)
	for i := range keys {
		keys[i].Object.NativeID = strconv.Itoa(i + 1)
	}
	connection := entity.Connection{Provider: entity.ProviderJiraCloud, AdapterKind: entity.AdapterBuiltin}
	assert.Equal(t, keys[:_jiraDirtyBatch], dirtyKeysForRun(connection, keys))
	assert.Equal(t, keys[:2], dirtyKeysForRun(connection, keys[:2]))
	connection.AdapterKind = entity.AdapterClient
	assert.Equal(t, keys, dirtyKeysForRun(connection, keys))
	connection = entity.Connection{Provider: entity.ProviderGitLab, AdapterKind: entity.AdapterBuiltin}
	assert.Equal(t, keys, dirtyKeysForRun(connection, keys))
}

func TestDirtyKeysForRunBoundsGitHubHistory(t *testing.T) {
	t.Parallel()
	connection := entity.Connection{Provider: entity.ProviderGitHub, AdapterKind: entity.AdapterBuiltin}
	keys := []entity.DirtyKey{{DataKind: "ci"}, {DataKind: "merge_requests"}}
	assert.Equal(t, keys[:1], dirtyKeysForRun(connection, keys))
	assert.Empty(t, dirtyKeysForRun(connection, nil))
	connection.AdapterKind = entity.AdapterClient
	assert.Equal(t, keys, dirtyKeysForRun(connection, keys))
}
