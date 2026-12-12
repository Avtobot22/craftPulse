package sync

import (
	"context"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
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
	u := newManifestTestUseCase(source, &manifestLease{}, clock.System{})
	result := &tally{}
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", "test-holder", result)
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
	u := newManifestTestUseCase(source, &manifestLease{}, clock.System{})
	result := &tally{}
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", "test-holder", result)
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
	u := newManifestTestUseCase(source, &manifestLease{}, clock.System{})
	f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", "test-holder", &tally{})
	require.NoError(t, err)
	require.NotNil(t, f)
	assert.Equal(t, "invalid_response", f.code)
	assert.True(t, f.stop)
}

type manifestLease struct {
	repo.SyncRepo
	holder   string
	until    time.Time
	renewals int
}

func (r *manifestLease) AcquireLease(_ context.Context, _, _ entity.ID, holder string, _ bool, until, now time.Time) (bool, error) {
	if r.holder != "" && holder != r.holder && now.Before(r.until) {
		return false, nil
	}
	r.holder, r.until = holder, until
	r.renewals++
	return true, nil
}

func newManifestTestUseCase(source Connect, leases *manifestLease, clk clock.Clock) *UseCase {
	return New(Deps{Connect: source, Normalize: manifestVersions{}, Repo: leases, Tx: collectionTx{}, Clock: clk, Rand: func() float64 { return 0 }})
}

type longManifest struct {
	Connect
	clock      *clock.Manual
	lease      *manifestLease
	requests   int
	stealAfter int
}

func (s *longManifest) Manifest(_ context.Context, _, _ entity.ID, in entity.ManifestInput) (entity.ManifestPage, error) {
	offset, _ := strconv.Atoi(in.Cursor)
	s.requests++
	s.clock.Advance(20 * time.Second)
	if s.requests == s.stealAfter {
		s.lease.holder = "another worker"
	}
	page := entity.ManifestPage{TotalCount: new(311)}
	end := min(offset+5, 311)
	for n := offset; n < end; n++ {
		page.Items = append(page.Items, entity.ManifestItem{RecordKind: "task", NativeID: strconv.Itoa(n + 1), Version: "1"})
	}
	if end < 311 {
		page.NextCursor = strconv.Itoa(end)
	}
	return page, nil
}

func TestReconcileRenewsLeaseThroughoutLongTaskManifest(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name                  string
		stealAfter, wantPages int
	}{{"all 311 tasks", 0, 63}, {"stop after ownership changes", 8, 8}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			clk := clock.NewManual(time.Now())
			leases := &manifestLease{}
			source := &longManifest{clock: clk, lease: leases, stealAfter: tc.stealAfter}
			u := newManifestTestUseCase(source, leases, clk)
			result := &tally{}
			f, err := u.compare(t.Context(), entity.ID{}, entity.ID{}, &entity.ConnectionScope{}, "tasks", "tasks", "test-holder", result)
			require.Nil(t, f)
			require.Equal(t, tc.wantPages, source.requests)
			require.Equal(t, tc.wantPages, leases.renewals)
			if tc.stealAfter > 0 {
				require.ErrorAs(t, err, new(*entity.RetryLaterError))
				return
			}
			require.NoError(t, err)
			require.Equal(t, 311, result.expected)
			require.True(t, leases.until.After(clk.Now()))
		})
	}
}
