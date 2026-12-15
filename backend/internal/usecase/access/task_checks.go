package access

import (
	"context"
	"slices"
	"sync"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Each batch uses one identity check, one bulk fetch and up to two searches.
// Two concurrent batches fit the adapter's eight slots per connection.
const (
	_taskBatchSize = 100
	_taskParallel  = 2
)

type taskConnection struct{ org, connection entity.ID }

type taskQueue struct {
	slots chan struct{}
	users int
}

// A request may leave while another page still needs some of its results.
type taskWork struct {
	cancel  context.CancelFunc
	readers int
}

type taskResult struct {
	key      checkKey
	target   target
	work     *taskWork
	done     chan struct{}
	decision string
}

func (c *checks) taskGroup(ctx context.Context, org, user entity.ID, targets []target, indices []int, out []string) {
	wait := c.reserveTasks(ctx, org, user, targets, indices, out)
	defer c.releaseTasks(wait)
	for _, r := range wait {
		c.metrics.CacheLookup(r == nil)
	}
	for offset, r := range wait {
		if r == nil {
			continue
		}
		select {
		case <-r.done:
			out[indices[offset]] = r.decision
		case <-ctx.Done():
			return
		}
	}
}

// Reserve all misses before chunking. Two pages can ask about the same
// tasks in different orders or with different filters and page boundaries.
func (c *checks) reserveTasks(ctx context.Context, org, user entity.ID, targets []target, indices []int, out []string) []*taskResult {
	wait := make([]*taskResult, len(indices))
	var owned []*taskResult
	work := &taskWork{}
	c.mu.Lock()
	defer c.mu.Unlock()
	for offset, i := range indices {
		t := targets[i]
		key := t.cacheKey(org, user)
		if decision, found := c.lookup(key); found {
			out[i] = decision
			continue
		}
		out[i] = entity.SourceUnknown
		r := c.tasks[key]
		if r == nil || r.work.readers == 0 {
			r = &taskResult{key: key, target: t, work: work, done: make(chan struct{}), decision: entity.SourceUnknown}
			c.tasks[key] = r
			owned = append(owned, r)
		}
		r.work.readers++
		wait[offset] = r
	}
	if len(owned) > 0 {
		conn := taskConnection{org, owned[0].key.connection}
		q := c.queues[conn]
		if q == nil {
			q = &taskQueue{slots: make(chan struct{}, _taskParallel)}
			c.queues[conn] = q
		}
		q.users++
		shared, cancel := context.WithCancel(context.WithoutCancel(ctx))
		work.cancel = cancel
		go c.dispatchTasks(shared, conn, q, owned, c.generation)
	}
	return wait
}

func (c *checks) releaseTasks(wait []*taskResult) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, r := range wait {
		if r != nil {
			r.work.readers--
			if r.work.readers == 0 {
				r.work.cancel()
			}
		}
	}
}

func (c *checks) dispatchTasks(ctx context.Context, conn taskConnection, q *taskQueue, owned []*taskResult, generation uint64) {
	defer c.leaveQueue(conn, q)
	var work sync.WaitGroup
	for batch := range slices.Chunk(owned, _taskBatchSize) {
		select {
		case q.slots <- struct{}{}:
			work.Go(func() {
				defer func() { <-q.slots }()
				c.checkTasks(ctx, batch, generation)
			})
		case <-ctx.Done():
			c.finishTasks(batch)
		}
	}
	work.Wait()
}

func (c *checks) leaveQueue(conn taskConnection, q *taskQueue) {
	c.mu.Lock()
	defer c.mu.Unlock()
	q.users--
	if q.users == 0 {
		delete(c.queues, conn)
	}
}

func (c *checks) finishTasks(batch []*taskResult) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, r := range batch {
		if c.tasks[r.key] == r {
			delete(c.tasks, r.key)
		}
		close(r.done)
	}
}

func (c *checks) checkTasks(ctx context.Context, batch []*taskResult, generation uint64) {
	defer c.finishTasks(batch)
	if ctx.Err() != nil {
		return
	}
	items := make([]entity.SourceAccessItem, len(batch))
	for i, r := range batch {
		items[i] = r.target.item()
	}
	first := batch[0]
	start := c.clock.Now()
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	res, err := c.sources.CheckAccess(ctx, first.key.org, first.key.connection, entity.SourceAccessInput{
		UserID: first.key.user, AccountNativeID: first.target.account.NativeID, Items: items,
	})
	if err != nil || ctx.Err() != nil || len(res.Decisions) != len(items) {
		c.metrics.CheckFailed(first.key.connection)
		return
	}
	for i, r := range batch {
		item := res
		item.Decisions = res.Decisions[i : i+1]
		r.decision = c.record(ctx, r.key, r.target, item, start, generation)
	}
}
