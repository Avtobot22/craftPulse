package github

import (
	"context"
	"crypto/sha256"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_runListingPages  = 4
	_runListingBudget = 12 * time.Second
	_runListingIdle   = 15 * time.Minute
	_runListingSlots  = 16
)

type runListingKey struct {
	org, conn  [16]byte
	repo       int64
	credential [32]byte
	manifest   bool
}

type runListings struct {
	mu      sync.Mutex
	entries map[runListingKey]*runListing
}

type runListing struct {
	mu                   sync.Mutex
	lastUsed             time.Time // Protected by runListings.mu.
	next, initial, total int
	pending              bool
	seen                 map[int64]bool
	rows                 []coordinate
}

func (s source) listingKey(repo repository, manifest bool) runListingKey {
	return runListingKey{org: s.org, conn: s.conn, repo: repo.ID, credential: sha256.Sum256([]byte(s.token)), manifest: manifest}
}

func (c *runListings) get(key runListingKey) *runListing {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	var oldest runListingKey
	var oldestTime time.Time
	for k, item := range c.entries {
		if now.Sub(item.lastUsed) > _runListingIdle {
			delete(c.entries, k)
		} else if oldestTime.IsZero() || item.lastUsed.Before(oldestTime) {
			oldest, oldestTime = k, item.lastUsed
		}
	}
	item := c.entries[key]
	if item == nil {
		if c.entries == nil {
			c.entries = make(map[runListingKey]*runListing)
		}
		if len(c.entries) >= _runListingSlots {
			delete(c.entries, oldest)
		}
		item = &runListing{next: 1}
		c.entries[key] = item
	}
	item.lastUsed = now
	return item
}

func (c *runListings) forget(key runListingKey) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.entries, key)
}

func preparingRuns() error {
	return adaptersdk.Preparing(time.Now().Add(2*time.Second), "reading GitHub workflow run listing")
}

// GitHub filters by creation time only. Index all update times, including reruns
// of old workflows. The worker retries preparing with its original checkpoint.
func (s source) selectRuns(ctx context.Context, repo repository, period adaptersdk.Period, cursor *adaptersdk.Cursor, limit int, manifest bool) ([]coordinate, error) {
	var after coordinate
	if cursor != nil {
		n, ok := numeric(cursor.NativeId)
		if !ok && cursor.NativeId != "" {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "invalid GitHub workflow run cursor")
		}
		after = coordinate{ID: n, UpdatedAt: cursor.ModifiedAt}
	}
	key := s.listingKey(repo, manifest)
	list := s.runs.get(key)
	if !list.mu.TryLock() {
		return nil, preparingRuns()
	}
	defer list.mu.Unlock()
	if list.next == 0 && after.ID == 0 && !list.pending {
		// New backfill, incremental overlap or reconciliation starts with a fresh listing.
		list.next, list.rows = 1, nil
	}
	if list.next != 0 {
		if err := list.advance(ctx, s, repo); err != nil {
			return nil, err
		}
	} else if manifest {
		// A continuation may only disclose IDs while the credential still has Actions access.
		var probe struct{}
		if err := s.get(ctx, "workflow_runs", runsPath(repo)+"?per_page=1", &probe); err != nil {
			return nil, err
		}
	}
	list.pending = false
	start := sort.Search(len(list.rows), func(i int) bool {
		r := list.rows[i]
		return compare(r, after) > 0 && (period.From == nil || !r.UpdatedAt.Before(*period.From))
	})
	rows := list.rows[start:min(start+limit, len(list.rows))]
	if period.To != nil {
		rows = rows[:sort.Search(len(rows), func(i int) bool { return !rows[i].UpdatedAt.Before(*period.To) })]
	}
	return slices.Clone(rows), nil
}

func (l *runListing) advance(ctx context.Context, s source, repo repository) error {
	slice, cancel := context.WithTimeout(ctx, _runListingBudget)
	defer cancel()
	for i := range _runListingPages {
		query := url.Values{"per_page": {"100"}, "exclude_pull_requests": {"true"}}
		if l.next > 1 {
			query.Set("page", strconv.Itoa(l.next))
		}
		pageCtx := slice
		if i == 0 {
			// A slow single page can use the normal source timeout.
			pageCtx = ctx
		}
		rows, total, next, err := readCIPage[coordinate](pageCtx, s, runsPath(repo), "workflow_runs", query, l.next)
		if err != nil {
			if i != 0 && slice.Err() != nil && ctx.Err() == nil {
				return preparingRuns()
			}
			return err
		}
		if err := l.appendPage(rows, total, next); err != nil {
			l.reset()
			return err
		}
		if slice.Err() != nil {
			l.pending = next == 0
			return preparingRuns()
		}
		if next == 0 {
			return nil
		}
	}
	return preparingRuns()
}

// New runs shift page boundaries. Accept only the exact overlap with the preceding
// page and leave new arrivals for the next round. A deletion requires a new scan.
func (l *runListing) appendPage(rows []coordinate, total, next int) error {
	if l.next == 1 {
		l.seen = make(map[int64]bool)
		l.total, l.initial = total, total
	}
	shift := total - l.total
	if shift < 0 || shift > len(rows) || shift > len(l.rows) {
		return preparingRuns()
	}
	for i, prev := range l.rows[len(l.rows)-shift:] {
		if rows[i].ID != prev.ID {
			return preparingRuns()
		}
	}
	for _, row := range rows[shift:] {
		if row.ID <= 0 || row.UpdatedAt.IsZero() || l.seen[row.ID] {
			return invalidCI("GitHub workflow run listing repeated or omitted an ID or update time")
		}
		l.seen[row.ID] = true
		l.rows = append(l.rows, row)
	}
	if len(l.rows) > l.initial || (len(l.rows) == l.initial) != (next == 0) || next != 0 && len(rows) == 0 {
		return invalidCI("GitHub workflow run listing was cut short")
	}
	l.next, l.total = next, total
	if next == 0 {
		slices.SortFunc(l.rows, compare)
		l.seen = nil
	}
	return nil
}

func (l *runListing) reset() {
	l.next, l.rows, l.seen = 1, nil, nil
}
