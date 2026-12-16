package access

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
)

var (
	_org      = entity.ID{0xa}
	_user     = entity.ID{0xb}
	_conn     = entity.ID{0xc}
	_instance = entity.ID{0xd}
)

type fakeTx struct{}

func (fakeTx) InTx(ctx context.Context, fn func(context.Context) error) error { return fn(ctx) }

func (fakeTx) JoinOrgTx(ctx context.Context, _ entity.ID, fn func(context.Context) error) error {
	return fn(ctx)
}

func (fakeTx) InOrgTx(ctx context.Context, _ entity.ID, fn func(context.Context) error) error {
	return fn(ctx)
}

type fakeOrg struct {
	profile  entity.Profile
	links    []entity.Link
	accounts map[entity.ID]entity.UserAccount
}

func (f *fakeOrg) Profile(context.Context, entity.ID, entity.ID, time.Time) (entity.Profile, error) {
	return f.profile, nil
}

func (f *fakeOrg) ProjectAreas(context.Context, entity.ID, time.Time) ([]entity.Link, error) {
	return f.links, nil
}

func (f *fakeOrg) UserSourceAccount(_ context.Context, _, user, instance entity.ID) (entity.UserAccount, bool, error) {
	a, ok := f.accounts[instance]
	return a, ok && user == _user, nil
}

// fakeSources answers CheckAccess by the native ID of the item; block holds every check until it is closed.
type fakeSources struct {
	reason    string
	mode      entity.AccessMode
	areas     []entity.AreaSource
	mu        sync.Mutex
	decision  map[string]string
	err       error
	maxAge    *int
	checkedAt func() time.Time
	block     chan struct{}
	calls     atomic.Int64
}

func (f *fakeSources) AreaSources(_ context.Context, _ entity.ID, ids []entity.ID) ([]entity.AreaSource, error) {
	var out []entity.AreaSource
	for i := range f.areas {
		a := f.areas[i]
		for _, id := range ids {
			if a.AreaID == id {
				out = append(out, a)
			}
		}
	}
	return out, nil
}

func (f *fakeSources) CheckAccess(ctx context.Context, _, _ entity.ID, in entity.SourceAccessInput) (entity.SourceAccessResult, error) {
	f.calls.Add(1)
	if f.block != nil {
		select {
		case <-f.block:
		case <-ctx.Done():
			return entity.SourceAccessResult{}, ctx.Err()
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return entity.SourceAccessResult{}, f.err
	}
	result := entity.SourceAccessResult{Mode: f.mode, MaxAgeSeconds: f.maxAge}
	for _, item := range in.Items {
		d, ok := f.decision[item.NativeID]
		if !ok {
			d = entity.SourceUnknown
		}
		result.Decisions = append(result.Decisions, entity.SourceAccessDecision{Decision: d, ReasonCode: f.reason, CheckedAt: f.checkedAt()})
	}
	return result, nil
}

func (f *fakeSources) set(native, decision string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.decision[native] = decision
}

type fakeAuditor struct {
	mu     sync.Mutex
	events []entity.AuditEvent
}

func (f *fakeAuditor) RecordSeparately(_ context.Context, e entity.AuditEvent) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.events = append(f.events, e)
	return nil
}

type fakeMetrics struct {
	hits, misses, failed atomic.Int64
	onFirstMiss          func()
}

func (m *fakeMetrics) CacheLookup(hit bool) {
	if hit {
		m.hits.Add(1)
		return
	}
	if m.misses.Add(1) == 1 && m.onFirstMiss != nil {
		m.onFirstMiss()
	}
}

func (m *fakeMetrics) CheckFailed(entity.ID) { m.failed.Add(1) }

type decideEnv struct {
	uc      *UseCase
	org     *fakeOrg
	sources *fakeSources
	audit   *fakeAuditor
	metrics *fakeMetrics
	clock   *clock.Manual
}

func newDecideEnv(edit ...func(*Deps)) *decideEnv {
	e := &decideEnv{
		org:     &fakeOrg{accounts: map[entity.ID]entity.UserAccount{_instance: {NativeID: "acc-1"}}},
		sources: &fakeSources{decision: map[string]string{}},
		audit:   &fakeAuditor{},
		metrics: &fakeMetrics{},
		clock:   clock.NewManual(time.Date(2026, 11, 14, 10, 0, 0, 0, time.UTC)),
	}
	e.sources.checkedAt = e.clock.Now
	d := Deps{
		Tx: fakeTx{}, Profiles: e.org, Structure: e.org, Accounts: e.org, Sources: e.sources, Auditor: e.audit,
		Metrics: e.metrics, Clock: e.clock,
	}
	for _, fn := range edit {
		fn(&d)
	}
	e.uc = New(d)
	return e
}

// area adds a source area of project collected by the connection under the native ID.
func (e *decideEnv) area(project entity.ID, native string, edit ...func(*entity.AreaSource)) entity.ID {
	id := entity.ID{0xe0, byte(len(e.sources.areas) + 1)}
	src := entity.AreaSource{
		AreaID: id, ConnectionID: _conn, InstanceID: _instance, Kind: entity.ScopeTrackerProject, NativeScopeID: native,
		Active: true, ConnectionStatus: entity.ConnectionActive,
	}
	for _, fn := range edit {
		fn(&src)
	}
	e.sources.areas = append(e.sources.areas, src)
	if !project.IsZero() {
		e.org.links = append(e.org.links, entity.Link{From: project, To: id})
	}
	return id
}

func (e *decideEnv) decide(t *testing.T, scope entity.Scope, q entity.SourceQuery) entity.Scope {
	t.Helper()
	out, err := e.uc.Decide(t.Context(), entity.Subject{OrganizationID: _org, UserID: _user}, scope, q)
	require.NoError(t, err)
	return out
}

func roleScope(projects ...entity.ID) entity.Scope {
	return entity.GrantScope(entity.ScopeGrant{Projects: projects})
}

func TestDecide_ProjectsOpenInAtLeastOneSource(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	allowed, deniedP, plain, unchecked, mixed := entity.ID{1}, entity.ID{2}, entity.ID{3}, entity.ID{4}, entity.ID{5}
	e.area(allowed, "P-ALLOWED")
	e.area(deniedP, "P-DENIED")
	e.area(unchecked, "P-UNKNOWN")
	e.area(mixed, "M-DENIED")
	e.area(mixed, "M-ALLOWED")
	e.sources.set("P-ALLOWED", entity.SourceAllowed)
	e.sources.set("P-DENIED", entity.SourceDenied)
	e.sources.set("M-DENIED", entity.SourceDenied)
	e.sources.set("M-ALLOWED", entity.SourceAllowed)

	got := e.decide(t, roleScope(allowed, deniedP, plain, unchecked, mixed), entity.SourceQuery{Projects: true})

	assert.ElementsMatch(t, []entity.ID{allowed, plain, mixed}, got.Projects(), "a project without sources is seen by its role")
	assert.True(t, got.Limited())
	assert.ElementsMatch(t, []entity.AccessNote{
		{Code: entity.NoteRestricted}, {Code: entity.NoteCheckUnavailable, ConnectionID: _conn},
	}, got.Notes(), "the notes tell why, never how many")
	assert.Empty(t, e.audit.events, "a list hides projects without a refusal")
}

func TestDecide_ClosesAreaThatCannotBeConfirmed(t *testing.T) {
	t.Parallel()
	project := entity.ID{1}
	tests := []struct {
		name       string
		giveSource func(*entity.AreaSource)
		giveEnv    func(*decideEnv)
		decision   string
		wantOpen   bool
		wantNote   *entity.AccessNote
		wantReason string
		wantCalls  int64
	}{
		{name: "allowed", decision: entity.SourceAllowed, wantOpen: true, wantCalls: 1},
		{
			name: "denied", decision: entity.SourceDenied, wantCalls: 1,
			wantNote: &entity.AccessNote{Code: entity.NoteRestricted}, wantReason: ReasonSourceDenied,
		},
		{
			name: "unknown", decision: entity.SourceUnknown, wantCalls: 1,
			wantNote: &entity.AccessNote{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}, wantReason: ReasonSourceUnavailable,
		},
		{
			name: "paused connection", decision: entity.SourceAllowed, wantCalls: 1,
			giveEnv: func(e *decideEnv) {
				e.sources.err = &entity.AdapterError{Class: entity.CallPaused, Code: entity.SourceRateLimited}
			},
			wantNote: &entity.AccessNote{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}, wantReason: ReasonSourceUnavailable,
		},
		{
			name: "access lost", decision: entity.SourceAllowed,
			giveSource: func(s *entity.AreaSource) { s.ConnectionStatus = entity.ConnectionAccessLost },
			wantNote:   &entity.AccessNote{Code: entity.NoteAccessLost, ConnectionID: _conn}, wantReason: ReasonSourceAccessLost,
		},
		{
			name: "deleted connection", decision: entity.SourceAllowed,
			giveSource: func(s *entity.AreaSource) { s.ConnectionStatus = entity.ConnectionDeleted },
			wantNote:   &entity.AccessNote{Code: entity.NoteAccessLost, ConnectionID: _conn}, wantReason: ReasonSourceAccessLost,
		},
		{
			name: "scope removed from the connection", decision: entity.SourceAllowed,
			giveSource: func(s *entity.AreaSource) { s.Active = false },
			wantNote:   &entity.AccessNote{Code: entity.NoteAccessLost, ConnectionID: _conn}, wantReason: ReasonSourceAccessLost,
		},
		{
			name: "no account of the user in the instance", decision: entity.SourceAllowed,
			giveEnv:  func(e *decideEnv) { e.org.accounts = nil },
			wantNote: &entity.AccessNote{Code: entity.NoteRestricted}, wantReason: ReasonSourceDenied,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			e := newDecideEnv()
			var edit []func(*entity.AreaSource)
			if tt.giveSource != nil {
				edit = append(edit, tt.giveSource)
			}
			area := e.area(project, "A-1", edit...)
			e.sources.set("A-1", tt.decision)
			if tt.giveEnv != nil {
				tt.giveEnv(e)
			}

			got := e.decide(t, roleScope(project), entity.SourceQuery{Operation: "listTasks", Areas: []entity.ID{area}})

			assert.Equal(t, tt.wantOpen, got.Area(area))
			assert.Equal(t, tt.wantCalls, e.sources.calls.Load())
			if tt.wantNote == nil {
				assert.False(t, got.Limited())
				assert.Empty(t, e.audit.events)
				return
			}
			assert.Equal(t, []entity.AccessNote{*tt.wantNote}, got.Notes())
			require.Len(t, e.audit.events, 1)
			ev := e.audit.events[0]
			assert.Equal(t, entity.AuditDenied, ev.Outcome)
			assert.Equal(t, tt.wantReason, ev.ReasonCode)
			assert.Equal(t, "listTasks", ev.Operation)
			assert.Equal(t, area, ev.ObjectID)
			assert.Equal(t, _user, ev.ActorID)
		})
	}
}

func TestDecide_AreaOutsideTheRolesIsNotChecked(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	foreign := e.area(entity.ID{9}, "F-1")
	e.sources.set("F-1", entity.SourceAllowed)

	got := e.decide(t, roleScope(entity.ID{1}), entity.SourceQuery{Areas: []entity.ID{foreign}})

	assert.False(t, got.Area(foreign))
	assert.False(t, got.Limited(), "an area outside the roles looks like a missing one")
	assert.Zero(t, e.sources.calls.Load())
	require.Len(t, e.audit.events, 1)
	assert.Equal(t, ReasonOutsideScope, e.audit.events[0].ReasonCode)
}

func TestDecide_ImportedAreaHasNoSourceRights(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	imported := entity.ID{0xf1}

	got := e.decide(t, entity.GrantScope(entity.ScopeGrant{Whole: true}), entity.SourceQuery{Areas: []entity.ID{imported}})

	assert.True(t, got.Area(imported), "no connection collected the area, the role decides")
	assert.Zero(t, e.sources.calls.Load())
}

func TestDecide_CacheKeepsADecisionAtMost60Seconds(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	q := entity.SourceQuery{Areas: []entity.ID{area}}

	assert.True(t, e.decide(t, roleScope(project), q).Area(area))
	e.sources.set("A-1", entity.SourceDenied)
	e.clock.Advance(59 * time.Second)
	assert.True(t, e.decide(t, roleScope(project), q).Area(area), "a repeated read within 60 s does not call CheckAccess")
	assert.Equal(t, int64(1), e.sources.calls.Load())
	assert.Equal(t, int64(1), e.metrics.hits.Load())

	e.clock.Advance(2 * time.Second)
	assert.False(t, e.decide(t, roleScope(project), q).Area(area), "after 60 s the source is asked again")
	assert.Equal(t, int64(2), e.sources.calls.Load())
	assert.Equal(t, int64(2), e.metrics.misses.Load())
}

func TestDecide_FreshnessOfTheModeShortensTheCache(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	maxAge := 10
	e.sources.maxAge = &maxAge
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	q := entity.SourceQuery{Areas: []entity.ID{area}}

	e.decide(t, roleScope(project), q)
	e.clock.Advance(9 * time.Second)
	e.decide(t, roleScope(project), q)
	e.clock.Advance(2 * time.Second)
	e.decide(t, roleScope(project), q)

	assert.Equal(t, int64(2), e.sources.calls.Load())
}

func TestDecide_UsesRemainingFreshnessOfSourceDecision(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	q := entity.SourceQuery{Areas: []entity.ID{area}}
	e.sources.set("A-1", entity.SourceAllowed)
	checked := e.clock.Now().Add(-50 * time.Second)
	e.sources.checkedAt = func() time.Time { return checked }

	require.True(t, e.decide(t, roleScope(project), q).Area(area))
	e.clock.Advance(9 * time.Second)
	require.True(t, e.decide(t, roleScope(project), q).Area(area))
	assert.Equal(t, int64(1), e.sources.calls.Load())

	e.clock.Advance(time.Second)
	got := e.decide(t, roleScope(project), q)
	assert.False(t, got.Area(area), "a repeated stale allow does not open the area")
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}}, got.Notes())
	assert.Equal(t, int64(2), e.sources.calls.Load())

	e.sources.checkedAt = e.clock.Now
	assert.True(t, e.decide(t, roleScope(project), q).Area(area), "a fresh answer opens the area immediately")
	assert.Equal(t, int64(3), e.sources.calls.Load())
}

func TestSourceExpiry(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 11, 14, 10, 0, 0, 0, time.UTC)
	for _, tt := range []struct {
		name    string
		mode    entity.AccessMode
		maxAge  *int
		checked time.Time
		expires time.Time
		fresh   bool
	}{
		{name: "no cache", maxAge: new(0), checked: now, fresh: true},
		{name: "missing timestamp", maxAge: new(60)},
		{name: "negative max age", maxAge: new(-1), checked: now},
		{name: "clock ahead", checked: now.Add(time.Second), expires: now.Add(time.Minute), fresh: true},
		{name: "synced", mode: entity.AccessSynced, maxAge: new(59), checked: now, expires: now.Add(time.Second), fresh: true},
		{name: "sync lag exhausts budget", mode: entity.AccessSynced, maxAge: new(60), checked: now},
		{name: "missing sync lag", mode: entity.AccessSynced, checked: now},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			res := entity.SourceAccessResult{Mode: tt.mode, MaxAgeSeconds: tt.maxAge, Decisions: []entity.SourceAccessDecision{{CheckedAt: tt.checked}}}
			expires, fresh := sourceExpiry(res, now, now)
			assert.Equal(t, tt.expires, expires)
			assert.Equal(t, tt.fresh, fresh)
		})
	}
}

func TestDecide_CountsRepeatedUnknownSourceChecks(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	q := entity.SourceQuery{Areas: []entity.ID{area}}
	e.sources.set("A-1", entity.SourceUnknown)
	e.sources.maxAge = new(60)

	for attempt := int64(1); attempt <= 3; attempt++ {
		got := e.decide(t, roleScope(project), q)
		assert.False(t, got.Area(area))
		assert.Equal(t, []entity.AccessNote{{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}}, got.Notes())
		assert.Equal(t, attempt, e.sources.calls.Load())
		assert.Equal(t, attempt, e.metrics.failed.Load())
	}

	e.sources.set("A-1", entity.SourceDenied)
	got := e.decide(t, roleScope(project), q)
	assert.False(t, got.Area(area))
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteRestricted}}, got.Notes())
	assert.Equal(t, int64(4), e.sources.calls.Load())
	assert.Equal(t, int64(3), e.metrics.failed.Load())
}

func TestDecide_SlowCheckClosesTheAreaAndIsNotKept(t *testing.T) {
	t.Parallel()
	e := newDecideEnv(func(d *Deps) { d.CheckTimeout = 50 * time.Millisecond })
	e.sources.block = make(chan struct{})
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	q := entity.SourceQuery{Areas: []entity.ID{area}}

	started := time.Now()
	got := e.decide(t, roleScope(project), q)

	assert.Less(t, time.Since(started), time.Second, "the read does not wait for the source beyond the budget")
	assert.False(t, got.Area(area))
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}}, got.Notes())
	assert.Equal(t, int64(1), e.metrics.failed.Load())
	close(e.sources.block)
	assert.True(t, e.decide(t, roleScope(project), q).Area(area), "a failed check is asked again on the next read")
	assert.Equal(t, int64(2), e.sources.calls.Load())
}

func TestDecide_SimultaneousMissesShareOneCheck(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	e.sources.block = make(chan struct{})
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	q := entity.SourceQuery{Areas: []entity.ID{area}}

	const readers = 8
	results := make([]bool, readers)
	var wg sync.WaitGroup
	for i := range readers {
		wg.Go(func() {
			results[i] = e.decide(t, roleScope(project), q).Area(area)
		})
	}
	require.Eventually(t, func() bool { return e.metrics.misses.Load() == readers }, time.Second, time.Millisecond)
	close(e.sources.block)
	wg.Wait()

	assert.Equal(t, int64(1), e.sources.calls.Load())
	for _, open := range results {
		assert.True(t, open)
	}
}

func TestDecide_DelayedMissReusesCompletedCheck(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	area := e.area(entity.ID{1}, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	item := target{id: area, source: e.sources.areas[0]}
	read := func() string { return e.uc.checks.decide(t.Context(), _org, _user, item) }

	// Let a second reader finish after the first missed the cache but
	// before it joined singleflight. No in-flight call remains to join.
	e.metrics.onFirstMiss = func() {
		assert.Equal(t, entity.SourceAllowed, read())
	}
	assert.Equal(t, entity.SourceAllowed, read())
	assert.Equal(t, int64(1), e.sources.calls.Load())
	assert.Equal(t, int64(2), e.metrics.misses.Load())
	assert.Zero(t, e.metrics.hits.Load())
}

func TestDecide_RestrictedObjectIsCheckedByItself(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceAllowed)
	e.sources.set("T-SECRET", entity.SourceDenied)
	e.sources.set("T-SHARED", entity.SourceAllowed)
	secret := entity.RestrictedObject{ID: entity.ID{0x51}, AreaID: area, Kind: entity.ObjectTask, NativeID: "T-SECRET"}
	shared := entity.RestrictedObject{ID: entity.ID{0x52}, AreaID: area, Kind: entity.ObjectTask, NativeID: "T-SHARED"}

	got := e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{area}, Objects: []entity.RestrictedObject{secret, shared}})

	assert.True(t, got.Area(area))
	assert.Equal(t, []entity.ID{shared.ID}, got.Objects())
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteRestricted}}, got.Notes())
	require.Len(t, e.audit.events, 1)
	assert.Equal(t, secret.ID, e.audit.events[0].ObjectID)
	assert.Equal(t, int64(3), e.sources.calls.Load())
}

func TestDecide_ObjectOfAClosedAreaIsClosed(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	e.sources.set("A-1", entity.SourceDenied)
	e.sources.set("T-1", entity.SourceAllowed)
	obj := entity.RestrictedObject{ID: entity.ID{0x51}, AreaID: area, Kind: entity.ObjectTask, NativeID: "T-1"}

	got := e.decide(t, roleScope(project), entity.SourceQuery{Objects: []entity.RestrictedObject{obj}})

	assert.Empty(t, got.Objects())
	assert.Equal(t, int64(1), e.sources.calls.Load(), "the object of a closed area is not asked")
}

func TestDecide_CacheEvictsTheOldestDecisions(t *testing.T) {
	t.Parallel()
	e := newDecideEnv(func(d *Deps) { d.CacheSize = 2 })
	project := entity.ID{1}
	natives := []string{"A-1", "A-2", "A-3"}
	areas := make([]entity.ID, 0, len(natives))
	for _, native := range natives {
		areas = append(areas, e.area(project, native))
		e.sources.set(native, entity.SourceAllowed)
	}
	for _, a := range areas {
		e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{a}})
	}
	require.Equal(t, int64(3), e.sources.calls.Load())
	assert.Equal(t, 2, e.uc.checks.cache.Len(), "the cache holds no more than its limit")

	e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{areas[2]}})
	assert.Equal(t, int64(3), e.sources.calls.Load(), "the newest decision is kept")
	e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{areas[0]}})
	assert.Equal(t, int64(4), e.sources.calls.Load(), "the oldest decision was evicted")
	assert.Equal(t, 2, e.uc.checks.cache.Len())
}

func TestDecide_UploadTokenKeepsItsScope(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	scope := roleScope(entity.ID{1})

	got, err := e.uc.Decide(t.Context(), entity.Subject{OrganizationID: _org, UploadTokenID: entity.ID{2}, ProjectID: entity.ID{1}}, scope,
		entity.SourceQuery{Projects: true})

	require.NoError(t, err)
	assert.Equal(t, scope, got)
	assert.Zero(t, e.sources.calls.Load())
}

func TestDecide_ObjectsAddToTheScopeOfTheirAreas(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	open := e.area(project, "A-1")
	closed := e.area(project, "A-2")
	e.sources.set("A-1", entity.SourceAllowed)
	e.sources.set("A-2", entity.SourceDenied)
	e.sources.set("T-1", entity.SourceAllowed)
	areas := e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{open, closed}})
	require.Len(t, e.audit.events, 1)

	obj := entity.RestrictedObject{ID: entity.ID{0x51}, AreaID: open, Kind: entity.ObjectTask, NativeID: "T-1"}
	got := e.decide(t, areas, entity.SourceQuery{Objects: []entity.RestrictedObject{obj}})

	assert.True(t, got.Area(open), "the areas opened before are kept")
	assert.False(t, got.Area(closed))
	assert.Equal(t, []entity.ID{obj.ID}, got.Objects())
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteRestricted}}, got.Notes(), "the note of the first step is kept")
	assert.Len(t, e.audit.events, 1, "a refused area is audited once per read")
}

func TestDecide_AccountChangeChecksCurrentAccount(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	q := entity.SourceQuery{Areas: []entity.ID{area}}

	e.org.accounts[_instance] = entity.UserAccount{SourceAccountID: entity.ID{1}, NativeID: "acc-1"}
	e.sources.set("A-1", entity.SourceAllowed)
	require.True(t, e.decide(t, roleScope(project), q).Area(area))

	e.org.accounts[_instance] = entity.UserAccount{SourceAccountID: entity.ID{2}, NativeID: "acc-2"}
	e.sources.set("A-1", entity.SourceDenied)
	assert.False(t, e.decide(t, roleScope(project), q).Area(area))
	assert.Equal(t, int64(2), e.sources.calls.Load())
}

func TestDecide_RecheckingRevokesPreviousGrants(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	otherArea := e.area(project, "A-2")
	obj := entity.RestrictedObject{ID: entity.ID{0x51}, AreaID: area, Kind: entity.ObjectTask, NativeID: "T-1"}
	other := entity.RestrictedObject{ID: entity.ID{0x52}, AreaID: otherArea, Kind: entity.ObjectTask, NativeID: "T-2"}
	for _, native := range []string{"A-1", "A-2", "T-1", "T-2"} {
		e.sources.set(native, entity.SourceAllowed)
	}
	initial := e.decide(t, roleScope(project), entity.SourceQuery{Objects: []entity.RestrictedObject{obj, other}})
	require.True(t, initial.Area(area))
	require.Contains(t, initial.Objects(), obj.ID)

	e.clock.Advance(_maxAge)
	e.sources.set("A-1", entity.SourceUnknown)
	got := e.decide(t, initial, entity.SourceQuery{Objects: []entity.RestrictedObject{obj}})

	assert.False(t, got.Area(area))
	assert.True(t, got.Area(otherArea))
	assert.Equal(t, []entity.ID{other.ID}, got.Objects())
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}}, got.Notes())
}

func TestTaskBatchCachesEachIssueForItsUser(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	e.sources.mode = entity.AccessUserToken
	source := entity.AreaSource{ConnectionID: entity.ID{4}, AreaID: entity.ID{6}, Kind: entity.ScopeTrackerProject, UserToken: true}
	targets := []target{
		{id: entity.ID{1}, source: source, object: &entity.RestrictedObject{Kind: entity.ObjectTask, NativeID: "101"}},
		{id: entity.ID{2}, source: source, object: &entity.RestrictedObject{Kind: entity.ObjectTask, NativeID: "102"}},
	}
	e.sources.set("101", entity.SourceAllowed)
	e.sources.set("102", entity.SourceDenied)
	want := []string{entity.SourceAllowed, entity.SourceDenied}
	assert.Equal(t, want, e.uc.run(t.Context(), _org, _user, targets))
	assert.Equal(t, want, e.uc.run(t.Context(), _org, _user, targets))
	assert.EqualValues(t, 1, e.sources.calls.Load())
	e.sources.set("101", entity.SourceDenied)
	assert.Equal(t, []string{entity.SourceDenied, entity.SourceDenied}, e.uc.run(t.Context(), _org, entity.ID{9}, targets))
	e.uc.checks.invalidate(_org, _user, source.ConnectionID)
	assert.Equal(t, []string{entity.SourceDenied, entity.SourceDenied}, e.uc.run(t.Context(), _org, _user, targets))
	assert.EqualValues(t, 3, e.sources.calls.Load())
}

func TestFindingVisibilityPreservesUnavailableSource(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	area := e.area(project, "A-1")
	finding := entity.FindingAccess{AreaID: area, Kind: entity.FindingCode}
	s := entity.Subject{OrganizationID: _org, UserID: _user}
	allowed, notes, err := e.uc.FindingVisibility(t.Context(), s, roleScope(project), "listFindings", []entity.FindingAccess{finding})
	require.NoError(t, err)
	assert.False(t, allowed[finding])
	assert.Equal(t, []entity.AccessNote{{Code: entity.NoteCheckUnavailable, ConnectionID: _conn}}, notes)
}

func TestProjectListReturnsOnFirstConfirmedAreaWithoutGrantingPendingAreas(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	project := entity.ID{1}
	slow := e.area(project, "slow")
	fast := e.area(project, "fast")
	e.sources.set("slow", entity.SourceDenied)
	e.sources.set("fast", entity.SourceAllowed)
	require.True(t, e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{fast}}).Area(fast))
	e.sources.block = make(chan struct{})
	defer close(e.sources.block)
	start := time.Now()
	got := e.decide(t, roleScope(project), entity.SourceQuery{Projects: true})
	assert.Less(t, time.Since(start), time.Second)
	assert.Equal(t, []entity.ID{project}, got.Projects())
	assert.True(t, got.Area(fast))
	assert.False(t, got.Area(slow))
	assert.Empty(t, got.Notes())
}

func TestDecide_PublicGitHubWithoutSourceAccount(t *testing.T) {
	t.Parallel()
	project := entity.ID{1}
	for _, tc := range []struct {
		name                string
		verified, inProject bool
		reason              string
		want                bool
		calls               int64
	}{
		{"project member", true, true, "github_public_repository", true, 1},
		{"outside project", true, false, "github_public_repository", false, 0},
		{"other source", false, true, "github_public_repository", false, 0},
		{"no public evidence", true, true, "", false, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newDecideEnv()
			delete(e.org.accounts, _instance)
			area := e.area(project, "7", func(s *entity.AreaSource) { s.Kind = entity.ScopeRepository; s.CanCheckPublicGitHub = tc.verified })
			e.sources.mode = entity.AccessServiceAccount
			e.sources.reason = tc.reason
			e.sources.set("7", entity.SourceAllowed)
			scope := roleScope(project)
			if !tc.inProject {
				scope = roleScope(entity.ID{2})
			}
			got := e.decide(t, scope, entity.SourceQuery{Areas: []entity.ID{area}, Objects: []entity.RestrictedObject{{ID: entity.ID{8}, AreaID: area, Kind: entity.ObjectTask, NativeID: "8"}}})
			assert.Equal(t, tc.want, got.Area(area))
			assert.Empty(t, got.Objects())
			assert.Equal(t, tc.calls, e.sources.calls.Load())
		})
	}
}

func TestManagerReadsPublicGitHubWithoutAccount(t *testing.T) {
	t.Parallel()
	e := newDecideEnv()
	delete(e.org.accounts, _instance)
	project, other := entity.ID{1}, entity.ID{2}
	e.org.profile = entity.Profile{Roles: []entity.RoleAssignment{{Role: entity.RoleProjectManager, ProjectID: project}}, Areas: entity.Areas{Projects: []entity.Area{{ID: project}}}}
	github := func(s *entity.AreaSource) { s.Kind = entity.ScopeRepository; s.CanCheckPublicGitHub = true }
	public := e.area(project, "7", github)
	private := e.area(project, "8", github)
	outside := e.area(other, "9", github)
	e.sources.mode = entity.AccessServiceAccount
	e.sources.reason = "github_public_repository"
	e.sources.set("7", entity.SourceAllowed)
	e.sources.set("8", entity.SourceDenied)
	e.sources.set("9", entity.SourceAllowed)
	viewer := entity.Subject{OrganizationID: _org, UserID: _user}
	for _, action := range []string{"mr.read", "report.read", "ci.read"} {
		granted, err := e.uc.Authorize(t.Context(), viewer, entity.AccessRequest{Action: action, Area: entity.AreaRef{Kind: entity.AreaProject, ID: project}})
		require.NoError(t, err)
		got := e.decide(t, granted, entity.SourceQuery{Areas: []entity.ID{public, private, outside}})
		assert.Equal(t, []entity.ID{public}, got.Areas())
	}
	e.clock.Advance(61 * time.Second)
	e.sources.set("7", entity.SourceDenied)
	got := e.decide(t, roleScope(project), entity.SourceQuery{Areas: []entity.ID{public}})
	assert.False(t, got.Area(public), "repo became private after the cached decision expired")
}
