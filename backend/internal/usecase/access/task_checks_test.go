package access

import (
	"context"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func taskTargets(e *decideEnv, n int) []target {
	e.sources.mode = entity.AccessUserToken
	source := entity.AreaSource{ConnectionID: _conn, AreaID: entity.ID{6}, Kind: entity.ScopeTrackerProject, UserToken: true}
	items := make([]target, n)
	for i := range items {
		id := strconv.Itoa(i + 1)
		e.sources.set(id, entity.SourceAllowed)
		items[i] = target{id: entity.ID{byte((i + 1) >> 8), byte(i + 1)}, source: source, object: &entity.RestrictedObject{Kind: entity.ObjectTask, NativeID: id}}
	}
	return items
}

func TestTaskChecksShareReorderedPagesAndSurviveFirstReaderLeaving(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	items := taskTargets(e, 337)
	e.sources.set("337", entity.SourceDenied)
	e.sources.block = make(chan struct{})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := make(chan struct{})
	go func() {
		e.uc.run(ctx, _org, _user, items)
		close(first)
	}()
	require.Eventually(t, func() bool { return e.sources.calls.Load() == 2 }, time.Second, time.Millisecond)
	other := slices.Clone(items[10:])
	slices.Reverse(other)
	other = append(other, other[0])
	var wg sync.WaitGroup
	const readers = 5
	results := make([][]string, readers)
	for i := range readers {
		wg.Go(func() { results[i] = e.uc.run(t.Context(), _org, _user, other) })
	}
	require.Eventually(t, func() bool {
		return e.metrics.misses.Load() == int64(len(items)+readers*len(other))
	}, time.Second, time.Millisecond)
	cancel()
	select {
	case <-first:
	case <-time.After(time.Second):
		t.Fatal("canceled reader still waiting for Jira")
	}
	assert.EqualValues(t, 2, e.sources.calls.Load())
	close(e.sources.block)
	wg.Wait()
	for _, decisions := range results {
		require.Len(t, decisions, len(other))
		assert.Equal(t, entity.SourceDenied, decisions[0])
		assert.Equal(t, entity.SourceDenied, decisions[len(other)-1])
		for _, d := range decisions[1 : len(other)-1] {
			require.Equal(t, entity.SourceAllowed, d)
		}
	}
	assert.EqualValues(t, 4, e.sources.calls.Load())
}

func TestTaskConnectionLimitAndIsolation(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	items := taskTargets(e, 101)
	e.sources.block = make(chan struct{})
	var wg sync.WaitGroup
	for i := range 3 {
		own := slices.Clone(items)
		for j := range own {
			own[j].linkVersion = int64(i)
		}
		wg.Go(func() { e.uc.run(t.Context(), _org, _user, own) })
	}
	require.Eventually(t, func() bool {
		return e.metrics.misses.Load() == 3*int64(len(items)) && e.sources.calls.Load() >= 2
	}, time.Second, time.Millisecond)
	assert.EqualValues(t, 2, e.sources.calls.Load())
	close(e.sources.block)
	wg.Wait()
	assert.EqualValues(t, 6, e.sources.calls.Load())
	require.Eventually(t, func() bool {
		c := e.uc.checks
		c.mu.Lock()
		defer c.mu.Unlock()
		return len(c.tasks) == 0 && len(c.queues) == 0
	}, time.Second, time.Millisecond)
}

func TestTaskCheckTimeoutIsNotCached(t *testing.T) {
	t.Parallel()
	e := newDecideEnv(func(d *Deps) { d.CheckTimeout = 30 * time.Millisecond })
	items := taskTargets(e, 2)
	e.sources.block = make(chan struct{})
	assert.Equal(t, []string{entity.SourceUnknown, entity.SourceUnknown}, e.uc.run(t.Context(), _org, _user, items))
	close(e.sources.block)
	assert.Equal(t, []string{entity.SourceAllowed, entity.SourceAllowed}, e.uc.run(t.Context(), _org, _user, items))
	e.clock.Advance(_maxAge)
	e.sources.set("1", entity.SourceDenied)
	assert.Equal(t, []string{entity.SourceDenied, entity.SourceAllowed}, e.uc.run(t.Context(), _org, _user, items))
	assert.EqualValues(t, 3, e.sources.calls.Load())
}
