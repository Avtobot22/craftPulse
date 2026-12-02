package sync

import (
	"context"
	"testing"
	"time"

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

type taskContentVersions struct {
	Normalize
	updated *time.Time
}

func (s taskContentVersions) CurrentTasks(context.Context, entity.ID, entity.ID, []string) (map[string]entity.TaskVersion, error) {
	return map[string]entity.TaskVersion{
		"legacy": {SourceUpdatedAt: s.updated},
		"empty":  {SourceUpdatedAt: s.updated, RelatedTasks: []byte("[]")},
	}, nil
}

func TestCompareRefreshesLegacyBuiltinJiraTaskContent(t *testing.T) {
	t.Parallel()
	at := time.Now()
	u := New(Deps{Normalize: taskContentVersions{updated: &at}})
	items := []entity.ManifestItem{
		{RecordKind: "task", NativeID: "legacy", UpdatedAt: &at},
		{RecordKind: "task", NativeID: "empty", UpdatedAt: &at},
	}
	area := entity.ID{1}
	for _, check := range []bool{false, true} {
		for i := range items {
			items[i].TaskContext = check
		}
		result := &tally{objectsSeen: map[entity.ObjectKey]entity.ManifestItem{}}
		require.NoError(t, u.compareBatch(t.Context(), entity.ID{}, area, &entity.ConnectionScope{}, "tasks", items, result))
		assert.Equal(t, 2, result.observed)
		if check {
			require.Len(t, result.dirty, 1)
			assert.Equal(t, "legacy", result.dirty[0].Object.NativeID)
		} else {
			assert.Empty(t, result.dirty)
		}
	}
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
