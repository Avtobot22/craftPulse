package access

import (
	"context"
	"strconv"
	"sync"
	"time"

	"github.com/hashicorp/golang-lru/v2/expirable"
	"golang.org/x/sync/singleflight"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
)

const (
	// _cacheSize bounds the decisions of one process: about 100 bytes each, a few megabytes in all.
	_cacheSize = 50_000
	// _checkTimeout keeps a read within the 5 s of NFR-001 (TZ 10.3).
	_checkTimeout = 2 * time.Second
	// _maxAge is the oldest decision of a source a read may rely on (NFR-011).
	_maxAge = 60 * time.Second
	// _parallelChecks bounds the checks one read runs at once.
	_parallelChecks = 8
)

type checkKey struct {
	version                              int64
	org, user, connection, item, account entity.ID
}

func (k checkKey) String() string {
	return k.org.String() + "/" + k.user.String() + "/" + k.connection.String() + "/" + k.item.String() + "/" + k.account.String() + "/" + strconv.FormatInt(k.version, 10)
}

type verdict struct {
	decision string
	expires  time.Time
}

// target is an area or an object with its own restriction, checked in the connection of its area with the
// account of the user in that instance.
type target struct {
	id          entity.ID
	source      entity.AreaSource
	linkVersion int64
	account     entity.UserAccount
	object      *entity.RestrictedObject
}

func (t target) item() entity.SourceAccessItem {
	if t.object != nil {
		return entity.SourceAccessItem{ObjectKind: string(t.object.Kind), NativeNS: t.object.NativeNS, NativeID: t.object.NativeID}
	}
	return entity.SourceAccessItem{AreaKind: t.source.Kind, NativeID: t.source.NativeScopeID}
}

// checks keep the answers of CheckAccess in memory of the process by the pair of a user and an area or an
// object, for at most 60 s and at most the freshness the adapter names (TZ 12.5.2). Simultaneous misses of
// one pair wait for one check. The library TTL is the hard bound in real time; the clock of the module
// decides the age, so the bound holds in tests with a manual clock as well.
type checks struct {
	mu         sync.Mutex
	generation uint64
	sources    Sources
	expired    func(context.Context, checkKey, target)
	metrics    Metrics
	clock      clock.Clock
	timeout    time.Duration
	cache      *expirable.LRU[checkKey, verdict]
	flight     singleflight.Group
}

func newChecks(s Sources, m Metrics, c clock.Clock, size int, timeout time.Duration) *checks {
	return &checks{sources: s, metrics: m, clock: c, timeout: timeout, cache: expirable.NewLRU[checkKey, verdict](size, nil, _maxAge)}
}

// decide returns allowed, denied or unknown; a failed or late check is unknown and is not kept, so the next
// read checks again.
func (c *checks) decide(ctx context.Context, org, user entity.ID, t target) string {
	key := t.cacheKey(org, user)
	if decision, found := c.cached(key); found {
		return decision
	}
	v, _, _ := c.flight.Do(key.String(), func() (any, error) {
		// A previous flight may have filled the cache between the initial
		// miss and Do. Recheck without counting a second caller lookup.
		if decision, found := c.lookup(key); found {
			return decision, nil
		}
		return c.check(ctx, key, t), nil
	})
	decision, ok := v.(string)
	if !ok {
		return entity.SourceUnknown
	}
	return decision
}

func (t target) cacheKey(org, user entity.ID) checkKey {
	return checkKey{org: org, user: user, connection: t.source.ConnectionID, item: t.id, account: t.account.SourceAccountID, version: t.linkVersion}
}

func (c *checks) cached(key checkKey) (string, bool) {
	decision, found := c.lookup(key)
	c.metrics.CacheLookup(found)
	return decision, found
}

func (c *checks) lookup(key checkKey) (string, bool) {
	v, found := c.cache.Get(key)
	return v.decision, found && c.clock.Now().Before(v.expires)
}

// check runs without the cancellation of the caller: the readers that wait for it in flight need its answer
// even when the first reader went away.
func (c *checks) check(ctx context.Context, key checkKey, t target) string {
	c.mu.Lock()
	generation := c.generation
	c.mu.Unlock()
	start := c.clock.Now()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), c.timeout)
	defer cancel()
	res, err := c.sources.CheckAccess(ctx, key.org, t.source.ConnectionID, entity.SourceAccessInput{
		UserID: key.user, AccountNativeID: t.account.NativeID, Items: []entity.SourceAccessItem{t.item()},
	})
	if err != nil || ctx.Err() != nil || len(res.Decisions) != 1 {
		c.metrics.CheckFailed(t.source.ConnectionID)
		return entity.SourceUnknown
	}
	return c.record(ctx, key, t, res, start, generation)
}

func (c *checks) record(ctx context.Context, key checkKey, t target, res entity.SourceAccessResult, start time.Time, generation uint64) string {
	decision := res.Decisions[0].Decision
	if t.source.UserToken && res.Mode != entity.AccessUserToken {
		c.metrics.CheckFailed(t.source.ConnectionID)
		return entity.SourceUnknown
	}
	if t.source.UserToken && (res.Decisions[0].ReasonCode == "expired" || res.Decisions[0].ReasonCode == "token_expired") {
		c.metrics.CheckFailed(t.source.ConnectionID)
		if c.expired != nil {
			c.expired(ctx, key, t)
		}
		return entity.SourceUnknown
	}
	if decision != entity.SourceAllowed && decision != entity.SourceDenied {
		c.metrics.CheckFailed(t.source.ConnectionID)
		return entity.SourceUnknown
	}
	expires, fresh := sourceExpiry(res, start, c.clock.Now())
	if !fresh {
		c.metrics.CheckFailed(t.source.ConnectionID)
		return entity.SourceUnknown
	}
	c.mu.Lock()
	if !expires.IsZero() && c.generation == generation {
		c.cache.Add(key, verdict{decision: decision, expires: expires})
	}
	c.mu.Unlock()
	return decision
}

// taskBatch reuses individual cached decisions and sends only the misses.
func (c *checks) taskBatch(ctx context.Context, org, user entity.ID, targets []target, indices []int, out []string) {
	c.mu.Lock()
	generation := c.generation
	c.mu.Unlock()
	var missing []int
	var items []entity.SourceAccessItem
	for _, i := range indices {
		t := targets[i]
		if decision, ok := c.cached(t.cacheKey(org, user)); ok {
			out[i] = decision
			continue
		}
		out[i] = entity.SourceUnknown
		missing = append(missing, i)
		items = append(items, t.item())
	}
	if len(missing) == 0 {
		return
	}
	first := targets[missing[0]]
	start := c.clock.Now()
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	res, err := c.sources.CheckAccess(ctx, org, first.source.ConnectionID, entity.SourceAccessInput{
		UserID: user, AccountNativeID: first.account.NativeID, Items: items,
	})
	if err != nil || ctx.Err() != nil || len(res.Decisions) != len(items) {
		c.metrics.CheckFailed(first.source.ConnectionID)
		return
	}
	for offset, i := range missing {
		t := targets[i]
		item := res
		item.Decisions = res.Decisions[offset : offset+1]
		out[i] = c.record(ctx, t.cacheKey(org, user), t, item, start, generation)
	}
}

// sourceExpiry bounds reuse by the age of the item's evidence. A timestamp
// ahead of the core clock cannot extend the lifetime past the start of the check.
func sourceExpiry(res entity.SourceAccessResult, start, now time.Time) (time.Time, bool) {
	checked := res.Decisions[0].CheckedAt
	if checked.IsZero() {
		return time.Time{}, false
	}
	if checked.After(start) {
		checked = start
	}

	ttl := int(_maxAge / time.Second)
	age := res.MaxAgeSeconds
	switch {
	case age != nil && *age < 0:
		return time.Time{}, false
	case res.Mode == entity.AccessSynced:
		// In synced mode the adapter reports how far behind the source it is.
		if age == nil || *age >= ttl {
			return time.Time{}, false
		}
		ttl -= *age
	case age != nil:
		if *age == 0 {
			return time.Time{}, now.Before(checked.Add(_maxAge))
		}
		ttl = min(ttl, *age)
	}
	expires := checked.Add(time.Duration(ttl) * time.Second)
	return expires, now.Before(expires)
}

type noMetrics struct{}

func (noMetrics) CacheLookup(bool) {}

func (noMetrics) CheckFailed(entity.ID) {}

func (c *checks) invalidate(org, user, conn entity.ID) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.generation++
	for _, key := range c.cache.Keys() {
		if key.org == org && key.user == user && key.connection == conn {
			c.cache.Remove(key)
			c.flight.Forget(key.String())
		}
	}
}
