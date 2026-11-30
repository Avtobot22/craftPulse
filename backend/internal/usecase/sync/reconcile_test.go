package sync

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type manifestSource struct {
	Connect
	pages map[string]entity.ManifestPage
}

func (s manifestSource) Manifest(_ context.Context, _, _ entity.ID, in entity.ManifestInput) (entity.ManifestPage, error) {
	return s.pages[in.Cursor], nil
}

type manifestVersions struct{ Normalize }

func (manifestVersions) AreaOf(context.Context, entity.ID, entity.ID, entity.ObjectKind, string) (entity.ID, error) {
	return entity.ID{}, entity.ErrNotFound
}

func TestCompareDetectsIncompleteManifest(t *testing.T) {
	t.Parallel()
	item := entity.ManifestItem{RecordKind: "task", NativeID: "1", Version: "1"}
	source := manifestSource{pages: map[string]entity.ManifestPage{
		"":     {Items: []entity.ManifestItem{item}, TotalCount: new(2), NextCursor: "next"},
		"next": {Items: []entity.ManifestItem{item}, TotalCount: new(2)},
	}}
	u := New(Deps{Connect: source, Normalize: manifestVersions{}})
	result := &tally{}
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", result)
	require.NoError(t, err)
	require.Nil(t, f)
	assert.Equal(t, 2, result.expected)
	assert.Equal(t, 2, result.missing, "the duplicate does not account for the omitted ID")
	assert.Len(t, result.dirty, 1, "only known IDs can be queued for targeted reread")
}

func TestCompareRejectsManifestCursorCycle(t *testing.T) {
	t.Parallel()
	source := manifestSource{pages: map[string]entity.ManifestPage{
		"":  {NextCursor: "a"},
		"a": {NextCursor: "b"},
		"b": {NextCursor: "a"},
	}}
	u := New(Deps{Connect: source, Normalize: manifestVersions{}})
	result := &tally{}
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", result)
	require.NoError(t, err)
	require.NotNil(t, f)
	assert.Equal(t, "invalid_response", f.code)
	assert.True(t, f.stop)
}

func TestCompareRejectsConflictingManifestVersions(t *testing.T) {
	t.Parallel()
	first := entity.ManifestItem{RecordKind: "task", NativeID: "1", Version: "1"}
	second := first
	second.Version = "2"
	source := manifestSource{pages: map[string]entity.ManifestPage{
		"":     {Items: []entity.ManifestItem{first}, NextCursor: "next", TotalCount: new(1)},
		"next": {Items: []entity.ManifestItem{second}, TotalCount: new(1)},
	}}
	u := New(Deps{Connect: source, Normalize: manifestVersions{}})
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", &tally{})
	require.NoError(t, err)
	require.NotNil(t, f)
	assert.Equal(t, "invalid_response", f.code)
	assert.True(t, f.stop)
}
