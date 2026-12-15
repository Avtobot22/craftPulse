package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	gosync "sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	workerctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/worker"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/adapterapi"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	connectrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/connect"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	syncrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/sync"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/queue"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/connect"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/ingest"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/normalize"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/sync"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	pg "github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

type syncEnv struct {
	app     *pgxpool.Pool
	owner   *pgxpool.Pool
	clock   *clock.Manual
	adapter *adapterServer
	connect *connect.UseCase
	uc      *sync.UseCase
	norm    *normalize.UseCase
	intake  *ingest.UseCase
	metrics syncMetrics
	reg     *prometheus.Registry
	org     entity.ID
	jitter  atomic.Value
}

func newSyncEnv(t *testing.T, scenario testadapter.Config) *syncEnv {
	t.Helper()
	db := newMigratedDB(t)
	ca := newTestCA(t, "internal CA")
	cfg, _ := ca.serverTLS(t, time.Now().Add(time.Hour))
	e := &syncEnv{
		app: db.pool(t, "craftpulse_app"), owner: db.pool(t, "craftpulse_owner"),
		clock: clock.NewManual(time.Date(2026, 11, 13, 10, 0, 0, 0, time.UTC)), adapter: testAdapter(t, cfg, scenario, _adapterKey),
		org: entity.ID(uuid.New()),
	}
	e.jitter.Store(0.0)
	require.NoError(t, platform.NewRepo(e.owner).CreateTenant(t.Context(), e.org, e.clock.Now()), "the organization has its knowledge counter")
	reg := prometheus.NewRegistry()
	caller, err := adapterapi.NewCaller(adapterapi.Config{
		InternalCA: ca.pool, Registerer: reg,
		Builtin: map[entity.Provider]adapterapi.Builtin{entity.ProviderJiraCloud: {URL: e.adapter.URL, Key: _adapterKey}},
	})
	require.NoError(t, err)
	e.connect, err = newConnect(e.app, adapterKeyring(t), caller, e.clock)
	require.NoError(t, err)
	orgs, rights, err := newOrgAccess(e.app, e.clock, e.connect, nil)
	require.NoError(t, err)
	intake, err := newIngest(e.app, sharedStore(t), e.connect, rights, orgs, e.clock, reg)
	require.NoError(t, err)
	e.intake = intake
	e.norm, err = newNormalize(e.app, sharedStore(t), intake, orgs, nil, e.clock)
	require.NoError(t, err)
	jobs, err := riverInsertClient(e.app)
	require.NoError(t, err)
	e.metrics, err = newSyncMetrics(reg)
	require.NoError(t, err)
	e.reg = reg
	e.uc = sync.New(sync.Deps{
		Keyring: adapterKeyring(t), Repo: syncrepo.NewRepo(e.app), Tenants: platform.NewRepo(e.app), Connect: e.connect, Ingest: intake, Normalize: e.norm,
		Queue: queue.New(jobs), Tx: persistent.NewTransactor(e.app), Metrics: e.metrics,
		Clock: e.clock, Rand: func() float64 { return e.jitter.Load().(float64) }, PageSize: 3,
	})
	return e
}

// connection writes an active connection to a project and queues its first page; the test adapter
// serves project 10000.
func (e *syncEnv) connection(t *testing.T, project string) entity.ID {
	t.Helper()
	inst, err := e.connect.EnsureInstance(t.Context(), e.org, entity.ProviderJiraCloud, _jiraInstance)
	require.NoError(t, err)
	id := entity.ID(uuid.Must(uuid.NewV7()))
	r := connectrepo.NewRepo(e.app)
	require.NoError(t, pg.InOrgTx(t.Context(), e.app, uuid.UUID(e.org), func(ctx context.Context) error {
		err := r.CreateConnection(ctx, entity.Connection{
			ID: id, OrganizationID: e.org, InstanceID: inst.ID, Name: "Jira", AdapterKind: entity.AdapterBuiltin,
			ContractVersion: "1", AccessMode: entity.AccessServiceAccount, Status: entity.ConnectionDraft, RowVersion: 1,
			CreatedBy: entity.ID(uuid.New()), CreatedAt: e.clock.Now(),
		})
		if err != nil {
			return err
		}
		_, err = r.AddScope(ctx, e.org, id, inst.ID, entity.NewScope{Kind: entity.ScopeTrackerProject, NativeScopeID: project, DisplayName: project}, e.clock.Now())
		return err
	}))
	_, err = e.owner.Exec(t.Context(), "UPDATE connect.connection SET status = 'active' WHERE id = $1", uuid.UUID(id))
	require.NoError(t, err)
	e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: id, DataKind: "tasks", CorrelationID: entity.ID(uuid.New())})
	return id
}

func (e *syncEnv) enqueue(t *testing.T, job entity.Job) {
	t.Helper()
	jobs, err := riverInsertClient(e.app)
	require.NoError(t, err)
	require.NoError(t, pg.InOrgTx(t.Context(), e.app, uuid.UUID(e.org), func(ctx context.Context) error {
		return queue.New(jobs).Enqueue(ctx, job, entity.QueueBulk)
	}))
}

type queued struct {
	id          int64
	kind        string
	args        []byte
	scheduledAt time.Time
}

// next is the oldest sync job not completed yet, whatever its time; nil when none is left.
func (e *syncEnv) next(t *testing.T, conn entity.ID) *queued {
	t.Helper()
	var q queued
	err := e.owner.QueryRow(t.Context(), `SELECT id, kind, args, scheduled_at FROM river_job
		WHERE kind IN ('sync.page', 'sync.history') AND state NOT IN ('completed', 'discarded', 'cancelled') AND args->>'connection_id' = $1
		ORDER BY id LIMIT 1`, conn.String()).Scan(&q.id, &q.kind, &q.args, &q.scheduledAt)
	if errors.Is(err, context.Canceled) || err != nil {
		return nil
	}
	return &q
}

// run executes the job as the worker does; fail stands for a crash right before the commit.
func (e *syncEnv) run(t *testing.T, q *queued, fail bool) error {
	t.Helper()
	complete := func(ctx context.Context) error {
		if fail {
			return errors.New("worker stopped before the commit")
		}
		tx, _ := pg.TxFrom(ctx)
		_, err := tx.Exec(ctx, "UPDATE river_job SET state = 'completed', finalized_at = now() WHERE id = $1", q.id)
		return err
	}
	holder := "river-job-" + strconv.FormatInt(q.id, 10)
	if q.kind == entity.KindSyncHistory {
		var job entity.SyncHistoryJob
		require.NoError(t, json.Unmarshal(q.args, &job))
		return e.uc.RunHistory(t.Context(), job, holder, complete)
	}
	var job entity.SyncPageJob
	require.NoError(t, json.Unmarshal(q.args, &job))
	return e.uc.RunPage(t.Context(), job, holder, complete)
}

// drain runs the jobs of the connection until none is left, moving the clock to each scheduled time.
func (e *syncEnv) drain(t *testing.T, conn entity.ID) int {
	t.Helper()
	n := 0
	for q := e.next(t, conn); q != nil; q = e.next(t, conn) {
		if wait := q.scheduledAt.Sub(e.clock.Now()); wait > 0 {
			e.clock.Advance(wait)
		}
		require.NoError(t, e.run(t, q, false))
		n++
		require.Less(t, n, 100, "collection does not end")
	}
	return n
}

func (e *syncEnv) state(t *testing.T, conn entity.ID) entity.SyncState {
	t.Helper()
	var st entity.SyncState
	require.NoError(t, pg.InOrgTx(t.Context(), e.app, uuid.UUID(e.org), func(ctx context.Context) error {
		var err error
		st, _, err = syncrepo.NewRepo(e.app).State(ctx, e.org, conn, "tasks")
		return err
	}))
	return st
}

func (e *syncEnv) accepted(t *testing.T, kind string) []string {
	t.Helper()
	rows, err := e.owner.Query(t.Context(), "SELECT native_id FROM ingest.record WHERE outcome = 'accepted' AND record_kind = $1 ORDER BY native_id", kind)
	require.NoError(t, err)
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		ids = append(ids, id)
	}
	return ids
}

func (e *syncEnv) intakeJournal(t *testing.T) string {
	t.Helper()
	var journal string
	require.NoError(t, e.owner.QueryRow(t.Context(), `
		SELECT json_build_object(
			'receipts', (SELECT json_agg(r ORDER BY id) FROM ingest.receipt AS r),
			'records', (SELECT json_agg(r ORDER BY receipt_id, record_no) FROM ingest.record AS r)
		)::text
	`).Scan(&journal))
	return journal
}

func (e *syncEnv) currentTaskIDs(t *testing.T) []string {
	t.Helper()
	var ids []string
	require.NoError(t, e.owner.QueryRow(t.Context(), `
		SELECT ARRAY(
			SELECT o.native_id
			FROM normalize.source_object AS o
			JOIN normalize.task_version AS v
				ON (v.organization_id, v.task_id) = (o.organization_id, o.id)
			WHERE o.organization_id = $1 AND v.superseded_seq IS NULL
			ORDER BY o.native_id
		)
	`, e.org).Scan(&ids))
	return ids
}

// manifest is the list of IDs the source reports for tasks (V-06).
func (e *syncEnv) manifest(t *testing.T, conn entity.ID) []string {
	t.Helper()
	var ids []string
	in := entity.ManifestInput{SchemaID: "tasks", Scope: entity.ScopeRef{Kind: entity.ScopeTrackerProject, NativeScopeID: "10000"}, Limit: 100}
	for {
		page, err := e.connect.Manifest(t.Context(), e.org, conn, in)
		require.NoError(t, err)
		for _, it := range page.Items {
			if !slices.Contains(ids, it.NativeID) {
				ids = append(ids, it.NativeID)
			}
		}
		if page.NextCursor == "" {
			break
		}
		in.Cursor = page.NextCursor
	}
	slices.Sort(ids)
	return ids
}

func unique(ids []string) []string {
	out := slices.Clone(ids)
	slices.Sort(out)
	return slices.Compact(out)
}

func TestSync_PagesCommitWithTheirCheckpoint(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")

	require.NoError(t, e.run(t, e.next(t, conn), false))
	first := e.state(t, conn)
	assert.Equal(t, entity.SyncBackfill, first.Phase)
	require.NotNil(t, first.CheckpointAt)
	assert.Contains(t, first.Cursor, `"modified_at":"2026-03-01T10:00:00Z"`, "the checkpoint is the cursor after page 1")
	assert.Equal(t, 1, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.receipt WHERE status = 'accepted'"), "the page is in the journal with it")

	e.drain(t, conn)
	done := e.state(t, conn)
	assert.Equal(t, entity.SyncIncremental, done.Phase, "the end of the selection ends the first load")
	assert.Nil(t, done.LastSuccessAt, "the last success waits for the reconciliation")
	assert.Equal(t, 1, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.reconcile'"))
	assert.Equal(t, 3, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.receipt WHERE manifest->>'schema_id' = 'tasks'"), "three pages of tasks")
	assert.Equal(t, e.manifest(t, conn), unique(e.accepted(t, "task")), "collected IDs are the IDs of the manifest (V-06)")
	assert.Len(t, e.accepted(t, "task_event"), 10)

	history := count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.history' AND state = 'completed' AND args->>'native_id' = '20003'")
	assert.Equal(t, 1, history, "the cut history of task 20003 is read on to its end")
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.history' AND state <> 'completed'"))

	accepted := count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.record WHERE outcome = 'accepted'")
	e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "tasks", CorrelationID: entity.ID(uuid.New())})
	e.drain(t, conn)
	assert.Equal(t, accepted, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.record WHERE outcome = 'accepted'"),
		"a new round reads back over its last window and adds nothing twice")
	assert.Positive(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.record WHERE outcome = 'replay'"), "what it reads again is a replay")
}

func TestSync_AdminPausePreservesCheckpoint(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")
	subject := entity.Subject{OrganizationID: e.org, UserID: entity.ID(uuid.New())}
	connection, err := e.connect.State(t.Context(), e.org, conn)
	require.NoError(t, err)
	setPaused := func(paused bool) {
		t.Helper()
		connection, err = e.connect.Update(t.Context(), subject, conn, connection.Connection.RowVersion, entity.ConnectionPatch{SyncPaused: &paused})
		require.NoError(t, err)
		require.Equal(t, paused, connection.Connection.SyncPaused)
	}

	require.NoError(t, e.run(t, e.next(t, conn), false))
	first := e.state(t, conn)
	require.Equal(t, entity.SyncBackfill, first.Phase)
	require.Equal(t, "partial", first.Completeness)
	next := e.next(t, conn)
	require.NotNil(t, next)
	require.Len(t, e.adapter.fetched(t), 1)

	setPaused(true)
	for range 2 {
		retry, ok := errors.AsType[*entity.RetryLaterError](e.run(t, next, false))
		require.True(t, ok, "the queued page should wait for the administrator")
		require.True(t, retry.At.After(e.clock.Now()))
		e.clock.Advance(retry.At.Sub(e.clock.Now()))
	}
	assert.Equal(t, first, e.state(t, conn))
	assert.Len(t, e.adapter.fetched(t), 1)
	assert.Equal(t, 1, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.receipt"))
	assert.Equal(t, 2, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.page'"))
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.reconcile'"))
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM sync.lease"))
	require.Equal(t, next, e.next(t, conn))

	setPaused(false)
	require.NoError(t, e.run(t, next, false))
	fetches := e.adapter.fetched(t)
	require.Len(t, fetches, 2)
	require.NotNil(t, fetches[1].Cursor)
	var checkpoint struct {
		Current string
		Cursors map[string]*entity.SourceCursor
	}
	require.NoError(t, json.Unmarshal([]byte(first.Cursor), &checkpoint))
	saved := checkpoint.Cursors[checkpoint.Current]
	require.NotNil(t, saved)
	assert.Equal(t, saved.NativeID, fetches[1].Cursor.NativeId)
	assert.True(t, saved.ModifiedAt.Equal(fetches[1].Cursor.ModifiedAt))
	assert.NotEqual(t, first.Cursor, e.state(t, conn).Cursor)
	e.drain(t, conn)

	setPaused(true)
	run := e.runner()
	reconciles := e.runs(t, conn)
	require.Len(t, reconciles, 1)
	reconcile := entity.SyncReconcileJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "tasks", RunID: reconciles[0].ID}
	before := e.adapter.hits.Load()
	err = e.uc.RunReconcile(t.Context(), reconcile, "paused-reconcile", nil)
	require.IsType(t, &entity.RetryLaterError{}, err)
	assert.Equal(t, before, e.adapter.hits.Load())
	assert.Equal(t, reconciles, e.runs(t, conn))
	assert.Nil(t, e.state(t, conn).LastSuccessAt)
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM sync.lease"))

	setPaused(false)
	run.settle(t)
	assert.Equal(t, "complete", e.state(t, conn).Completeness)
	assert.NotNil(t, e.state(t, conn).LastSuccessAt)
}

func TestSync_InterruptedPageIsReadAgainWithoutDuplicates(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")
	require.NoError(t, e.run(t, e.next(t, conn), false))
	require.NoError(t, e.run(t, e.next(t, conn), false))
	afterTwo := e.state(t, conn)

	third := e.next(t, conn)
	require.Error(t, e.run(t, third, true), "the worker stops before the commit of page 3")
	assert.Equal(t, afterTwo.Cursor, e.state(t, conn).Cursor, "nothing of page 3 is committed")
	assert.Equal(t, third.id, e.next(t, conn).id, "the same job repeats page 3")

	e.drain(t, conn)
	assert.Equal(t, 3, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.receipt WHERE manifest->>'schema_id' = 'tasks'"),
		"page 2 is not read again and page 3 is in the journal once")
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.record WHERE outcome = 'replay' AND record_kind = 'task'"))
	assert.Equal(t, e.manifest(t, conn), unique(e.accepted(t, "task")))
}

func TestSync_RateLimitHoldsEveryRequest(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{
		{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 2, Attempts: []int{1}, Kind: testadapter.FaultRateLimited, RetryAfterSeconds: 30},
	}})
	conn := e.connection(t, "10000")
	require.NoError(t, e.run(t, e.next(t, conn), false))
	journal := e.intakeJournal(t)
	start := e.clock.Now()
	require.NoError(t, e.run(t, e.next(t, conn), false))
	assert.Equal(t, journal, e.intakeJournal(t), "the rate-limited read cannot change the intake journal")
	retry := e.next(t, conn)
	assert.True(t, start.Add(30*time.Second).Equal(retry.scheduledAt), "the page waits for the end of the pause: %s", retry.scheduledAt)
	assert.Equal(t, "rate_limited", e.state(t, conn).LastErrorCode)

	hits := e.adapter.hits.Load()
	require.NoError(t, e.run(t, retry, false), "a run before the end of the pause")
	assert.Equal(t, hits, e.adapter.hits.Load(), "no request reaches the adapter during the pause")
	assert.Equal(t, journal, e.intakeJournal(t), "the deferred attempt cannot change the intake journal")
	e.runner().settle(t)
	assert.Equal(t, e.manifest(t, conn), e.currentTaskIDs(t))
}

func TestSync_RecountOnlyWhenActivityStateChanges(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{
		{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 2, Attempts: []int{1, 2}, Kind: testadapter.FaultUnavailable},
		{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 2, Attempts: []int{3}, Kind: testadapter.FaultHang, DelayMS: 10},
	}})
	conn := e.connection(t, "10000")
	// Drain each recount so queue deduplication cannot hide a new one.
	for _, step := range []struct {
		reason   string
		recounts int64
	}{
		{"", 1}, // first page
		{"unavailable", 1},
		{"unavailable", 0}, // unchanged retry
		{"timeout", 1},     // new failure reason
		{"", 1},            // recovery before the last page
	} {
		q := e.next(t, conn)
		require.NotNil(t, q)
		if wait := q.scheduledAt.Sub(e.clock.Now()); wait > 0 {
			e.clock.Advance(wait)
		}
		require.NoError(t, e.run(t, q, false))
		st := e.state(t, conn)
		require.Equal(t, step.reason, st.LastErrorCode)
		updated, err := e.owner.Exec(t.Context(), `UPDATE river_job SET state='completed', finalized_at=now()
			WHERE kind='calc.recount' AND state='available' AND args->>'connection_id'=$1`, conn.String())
		require.NoError(t, err)
		assert.Equal(t, step.recounts, updated.RowsAffected(), "after %q", step.reason)
	}
}

func TestSync_NextPageFailureKeepsTheCursorAndJournal(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		kind    string
		delayMS int
		code    string
	}{
		{kind: testadapter.FaultHang, delayMS: 10, code: "timeout"},
		{kind: testadapter.FaultUnavailable, code: "unavailable"},
	} {
		t.Run(tc.code, func(t *testing.T) {
			t.Parallel()
			e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{
				{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 2, Attempts: []int{1}, Kind: tc.kind, DelayMS: tc.delayMS},
			}})
			conn := e.connection(t, "10000")
			require.NoError(t, e.run(t, e.next(t, conn), false))
			before := e.state(t, conn)
			journal := e.intakeJournal(t)
			require.NoError(t, e.run(t, e.next(t, conn), false))
			failed := e.state(t, conn)
			assert.Equal(t, before.Cursor, failed.Cursor)
			assert.Equal(t, before.Cursor, failed.FailedCursor)
			assert.Equal(t, tc.code, failed.LastErrorCode)
			assert.Equal(t, "failed", failed.LastOutcome)
			assert.Equal(t, before.LastSuccessAt, failed.LastSuccessAt)
			assert.Equal(t, before.Watermark, failed.Watermark)
			assert.Equal(t, journal, e.intakeJournal(t), "the failed page cannot change the intake journal")

			e.runner().settle(t)
			assert.Equal(t, e.manifest(t, conn), e.currentTaskIDs(t),
				"collection resumes without missing or duplicate current tasks")
		})
	}
}

func TestSync_RejectedRecordDoesNotAdvanceCheckpoint(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{
		{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 2, Attempts: []int{1}, Kind: testadapter.FaultSchemaViolation},
	}})
	conn := e.connection(t, "10000")
	require.NoError(t, e.run(t, e.next(t, conn), false))
	before := e.state(t, conn)
	require.NoError(t, e.run(t, e.next(t, conn), false))

	failed := e.state(t, conn)
	assert.Equal(t, before.Cursor, failed.Cursor)
	assert.Equal(t, before.Cursor, failed.FailedCursor)
	assert.Equal(t, before.Watermark, failed.Watermark)
	assert.Equal(t, before.LastSuccessAt, failed.LastSuccessAt)
	assert.Equal(t, "invalid_response", failed.LastErrorCode)
	assert.Equal(t, 1, count(t, t.Context(), e.owner, "SELECT count(*) FROM ingest.receipt WHERE status = 'partial'"))

	e.runner().settle(t)
	assert.Equal(t, e.manifest(t, conn), e.currentTaskIDs(t))
	assert.Empty(t, e.state(t, conn).FailedCursor)
	assert.NotNil(t, e.state(t, conn).Watermark)
}

func TestSync_AuthStopsCollection(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{{Operation: testadapter.OpFetch, Kind: testadapter.FaultAuth}}})
	conn := e.connection(t, "10000")
	start := time.Now()
	require.NoError(t, e.run(t, e.next(t, conn), false))
	st := e.state(t, conn)
	assert.Equal(t, entity.SyncStopped, st.Phase)
	assert.Equal(t, "auth", st.LastErrorCode)
	assert.Nil(t, e.next(t, conn), "no repeat after 401")
	assert.Equal(t, int64(1), e.adapter.hits.Load())
	families, err := e.reg.Gather() // first scrape, after the error
	require.NoError(t, err)
	for _, f := range families {
		if f.GetName() == "craftpulse_sync_last_auth_error_timestamp_seconds" {
			require.Len(t, f.GetMetric(), 1)
			assert.GreaterOrEqual(t, f.GetMetric()[0].GetGauge().GetValue(), float64(start.Unix()))
			return
		}
	}
	t.Fatal("collection authentication failure timestamp was not exported")
}

func TestSync_UnavailableSourceIsRepeatedWithBackoff(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{{Operation: testadapter.OpFetch, Kind: testadapter.FaultUnavailable}}})
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second, 30 * time.Second}
	moments := map[float64][]time.Duration{}
	for _, jitter := range []float64{0.1, 0.9} {
		e.jitter.Store(jitter)
		conn := e.connection(t, "P-"+strconv.FormatFloat(jitter, 'f', 1, 64))
		for i, base := range want {
			q := e.next(t, conn)
			if wait := q.scheduledAt.Sub(e.clock.Now()); wait > 0 {
				e.clock.Advance(wait)
			}
			require.NoError(t, e.run(t, q, false))
			pause := e.next(t, conn).scheduledAt.Sub(e.clock.Now())
			assert.GreaterOrEqual(t, pause, base, "pause %d", i)
			assert.LessOrEqual(t, pause, base+base/2, "pause %d", i)
			moments[jitter] = append(moments[jitter], pause)
		}
		assert.Equal(t, "unavailable", e.state(t, conn).LastErrorCode)
	}
	assert.NotEqual(t, moments[0.1], moments[0.9], "connections do not repeat together")
}

func TestSync_OneRunPerConnection(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{Faults: []testadapter.Fault{
		{Operation: testadapter.OpFetch, SchemaID: "tasks", Page: 1, Attempts: []int{1}, Kind: testadapter.FaultHang, DelayMS: 500},
	}})
	conn := e.connection(t, "10000")
	q := e.next(t, conn)
	e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "accounts"})
	var other queued
	require.NoError(t, e.owner.QueryRow(t.Context(), `SELECT id,kind,args,scheduled_at FROM river_job
        WHERE kind='sync.page' AND args->>'connection_id'=$1 AND args->>'data_kind'='accounts'`, conn.String()).Scan(&other.id, &other.kind, &other.args, &other.scheduledAt))
	runs := []*queued{q, &other}
	var inflight, peak atomic.Int64
	e.adapter.Config.Handler = countingInflight(e.adapter.Config.Handler, &inflight, &peak)
	errs := make([]error, 2)
	var wg gosync.WaitGroup
	for i := range errs {
		wg.Go(func() { errs[i] = e.run(t, runs[i], false) })
		time.Sleep(50 * time.Millisecond)
	}
	wg.Wait()
	var retry *entity.RetryLaterError
	assert.True(t, errors.As(errs[0], &retry) || errors.As(errs[1], &retry), "the second run waits for the lease: %v", errs)
	assert.Equal(t, int64(1), peak.Load(), "the adapter is never called twice at once for one connection")

	_, err := e.owner.Exec(t.Context(), "INSERT INTO sync.lease (organization_id, connection_id, holder, lease_until) VALUES ($1, $2, 'dead-process', $3) ON CONFLICT (organization_id, connection_id, github_ci) DO UPDATE SET holder = 'dead-process', lease_until = EXCLUDED.lease_until",
		uuid.UUID(e.org), uuid.UUID(conn), e.clock.Now().Add(120*time.Second))
	require.NoError(t, err)
	require.ErrorAs(t, e.run(t, e.next(t, conn), false), &retry, "a lease of a dead process holds")
	e.clock.Advance(121 * time.Second)
	require.NoError(t, e.run(t, e.next(t, conn), false), "it runs out by itself")
	assert.LessOrEqual(t, _rescueAfter+_jobTimeout, 5*time.Minute, "a job of a dead process comes back within the 300 s of NFR-009")
}

// countingInflight counts the calls of the contract served at once and keeps the peak.
func countingInflight(next http.Handler, inflight, peak *atomic.Int64) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := inflight.Add(1)
		defer inflight.Add(-1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		next.ServeHTTP(w, r)
	})
}

func TestSync_WorkerCompletesJobsInTheTransactionOfTheirResult(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	calculator, err := newCalc(e.app, calcModules{}, e.clock, e.reg)
	require.NoError(t, err)
	workers := river.NewWorkers()
	workerctrl.Register(workers, workerctrl.Deps{Collection: e.uc, Normalizer: e.norm, Calculator: calculator})
	client, err := river.NewClient(riverpgxv5.New(e.app), &river.Config{
		Queues: map[string]river.QueueConfig{entity.QueueBulk: {MaxWorkers: 2}}, Workers: workers,
		JobTimeout: _jobTimeout, RescueStuckJobsAfter: _rescueAfter, FetchCooldown: 20 * time.Millisecond, FetchPollInterval: 50 * time.Millisecond,
	})
	require.NoError(t, err)
	require.NoError(t, client.Start(context.WithoutCancel(t.Context())))
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = client.Stop(ctx)
	})
	conn := e.connection(t, "10000")

	require.Eventually(t, func() bool { return e.state(t, conn).Phase == entity.SyncIncremental }, 30*time.Second, 100*time.Millisecond)
	require.Eventually(t, func() bool {
		return count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind IN ('sync.page', 'sync.history') AND state <> 'completed'") == 0
	}, 30*time.Second, 100*time.Millisecond, "every job of collection is completed")
	assert.Equal(t, 1, count(t, t.Context(), e.owner, `SELECT count(*) FROM river_job
		WHERE kind = 'sync.reconcile' AND COALESCE((args->>'round')::int, 0) = 0`))
	assert.Equal(t, e.manifest(t, conn), unique(e.accepted(t, "task")))
	// The queued reconciliation can already hold the connection lease.
	assert.Zero(t, count(t, t.Context(), e.owner, `SELECT count(*) FROM sync.lease l
		JOIN river_job j ON l.holder = 'river-job-' || j.id::text
		WHERE j.kind IN ('sync.page', 'sync.history')`), "completed collection jobs release their leases")
	require.Eventually(t, func() bool {
		return count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'normalize.batch' AND state <> 'completed'") == 0
	}, 30*time.Second, 100*time.Millisecond, "every job of normalization is completed")
	assert.Equal(t, len(unique(e.accepted(t, "task"))), count(t, t.Context(), e.owner,
		"SELECT count(*) FROM normalize.task_version WHERE superseded_seq IS NULL"), "every collected task has its current version")
	assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM normalize.task_event WHERE observed_via NOT IN ('backfill', 'incremental')"))
}

// TestSync_OverlapDoesNotPileUp starts new rounds of the increment: each reads back from the cursor of the step
// by the overlap, and the cursor it keeps is not moved back by it.
func TestSync_OverlapDoesNotPileUp(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")
	e.drain(t, conn)
	cursors := func() map[string]*entity.SourceCursor {
		var p struct {
			Cursors map[string]*entity.SourceCursor `json:"cursors"`
		}
		require.NoError(t, json.Unmarshal([]byte(e.state(t, conn).Cursor), &p))
		return p.Cursors
	}
	e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "tasks", CorrelationID: entity.ID(uuid.New())})
	e.drain(t, conn)
	before := cursors()
	for range 3 {
		e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "tasks", CorrelationID: entity.ID(uuid.New())})
		e.drain(t, conn)
		after := cursors()
		for key, c := range after {
			require.NotNil(t, c, key)
			require.NotNil(t, before[key], key)
			assert.Equal(t, before[key].ModifiedAt, c.ModifiedAt, "a round with nothing new keeps the cursor of %s", key)
		}
		before = after
	}
}

// TestSync_HistoryRepeatsAfterRateLimit reads on a cut history while the source limits the rate: the job comes
// back after the pause and reads the history to its end.
func TestSync_HistoryRepeatsAfterRateLimit(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")
	limited := false
	for q := e.next(t, conn); q != nil; q = e.next(t, conn) {
		if wait := q.scheduledAt.Sub(e.clock.Now()); wait > 0 {
			e.clock.Advance(wait)
		}
		if q.kind == entity.KindSyncHistory && !limited {
			limited = true
			require.NoError(t, e.adapter.src.SetConfig(testadapter.Config{Faults: []testadapter.Fault{
				{Operation: testadapter.OpFetch, SchemaID: "task_events", Kind: testadapter.FaultRateLimited, RetryAfterSeconds: 30},
			}}))
			require.NoError(t, e.run(t, q, false))
			require.NoError(t, e.adapter.src.SetConfig(testadapter.Config{}))
			assert.Equal(t, 1, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.history' AND state <> 'completed'"),
				"the limited read waits for its repeat")
			continue
		}
		require.NoError(t, e.run(t, q, false))
	}
	require.True(t, limited, "the page cuts a history")
	assert.Equal(t, 2, count(t, t.Context(), e.owner, "SELECT count(*) FROM river_job WHERE kind = 'sync.history' AND state = 'completed' AND args->>'native_id' = '20003'"),
		"the limited read and its repeat")
}

// TestSync_EveryStepOfANewRoundReadsBack: a new round reads every step back from its cursor by the overlap, not
// only the first one, so objects changed while the last round read are not lost in any schema or scope.
func TestSync_EveryStepOfANewRoundReadsBack(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	conn := e.connection(t, "10000")
	e.drain(t, conn)
	before := len(e.adapter.fetched(t))
	e.enqueue(t, entity.SyncPageJob{OrganizationID: e.org, ConnectionID: conn, DataKind: "tasks", CorrelationID: entity.ID(uuid.New())})
	e.drain(t, conn)
	first := map[string]bool{}
	for _, in := range e.adapter.fetched(t)[before:] {
		schema := string(in.SchemaId)
		if first[schema] || len(in.ObjectKeys) > 0 {
			continue
		}
		first[schema] = true
		require.NotNil(t, in.Cursor, schema)
		assert.Empty(t, in.Cursor.NativeId, "the first page of %s in the round reads back by time", schema)
	}
	assert.Len(t, first, 2, "tasks and task_events")
}

func TestSync_GitHubActionsLease(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	inst, err := e.connect.EnsureInstance(t.Context(), e.org, entity.ProviderGitHub, "github.com")
	require.NoError(t, err)
	id := entity.ID(uuid.Must(uuid.NewV7()))
	repo := syncrepo.NewRepo(e.app)
	now := e.clock.Now()
	require.NoError(t, pg.InOrgTx(t.Context(), e.app, uuid.UUID(e.org), func(ctx context.Context) error {
		require.NoError(t, connectrepo.NewRepo(e.app).CreateConnection(ctx, entity.Connection{
			ID: id, OrganizationID: e.org, InstanceID: inst.ID, Name: "GitHub", AdapterKind: entity.AdapterBuiltin,
			ContractVersion: "1", AccessMode: entity.AccessServiceAccount, Status: entity.ConnectionDraft, RowVersion: 1,
			CreatedBy: entity.ID(uuid.New()), CreatedAt: now,
		}))
		acquire := func(holder string, ci bool) bool {
			got, err := repo.AcquireLease(ctx, e.org, id, holder, ci, now.Add(time.Minute), now)
			require.NoError(t, err)
			return got
		}
		require.True(t, acquire("actions", true))
		held, err := repo.LeaseHeld(ctx, e.org, id, false, now)
		require.NoError(t, err)
		require.False(t, held)
		require.True(t, acquire("pulls", false))
		require.False(t, acquire("other pulls", false))
		require.False(t, acquire("other actions", true))
		require.NoError(t, repo.ReleaseLease(ctx, e.org, id, "pulls"))
		require.False(t, acquire("other actions", true))
		return repo.ReleaseLease(ctx, e.org, id, "actions")
	}))
}
