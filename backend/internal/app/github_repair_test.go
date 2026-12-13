// TEMP github-repair: remove this test after synchronization.
package app

import (
	"bytes"
	"context"
	"io"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	connectrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/connect"
	syncrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/sync"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/queue"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/sync"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type repairSource struct {
	sync.Connect
	lists   int
	fetches int
	pages   map[string][]byte
}

func (s *repairSource) Manifest(_ context.Context, _, _ entity.ID, in entity.ManifestInput) (entity.ManifestPage, error) {
	s.lists++
	if s.lists == 1 {
		return entity.ManifestPage{}, &entity.AdapterError{Class: entity.CallSource, Code: entity.SourceRateLimited, RetryAfter: 3 * time.Minute}
	}
	item := entity.ManifestItem{RecordKind: "merge_request", NativeID: "101"}
	if in.SchemaID == "ci_runs" {
		item = entity.ManifestItem{RecordKind: "ci_run", NativeID: "5004"}
	}
	page := entity.ManifestPage{Items: []entity.ManifestItem{item, item}}
	if in.SchemaID == "merge_requests" && in.Cursor == "" {
		page.NextCursor = "next"
	}
	return page, nil
}

func (s *repairSource) Fetch(_ context.Context, _, _ entity.ID, in entity.FetchInput) (io.ReadCloser, error) {
	s.fetches++
	key := in.ObjectKeys[0].NativeID
	if in.Cursor != nil {
		key += "/" + in.Cursor.NativeID
	}
	return io.NopCloser(bytes.NewReader(s.pages[key])), nil
}

func TestGitHubRepairResumeAndDrain(t *testing.T) {
	t.Parallel()
	e := newSyncEnv(t, testadapter.Config{})
	e.clock.Advance(time.Since(e.clock.Now()) + time.Hour)
	ctx := t.Context()
	const repo = "1409711297"
	inst, err := e.connect.EnsureInstance(ctx, e.org, entity.ProviderGitHub, _githubInstance)
	require.NoError(t, err)
	c := connectrepo.NewRepo(e.app)
	tx := persistent.NewTransactor(e.app)
	j := entity.GitHubRepair{Org: e.org, Connection: entity.ID(uuid.New())}
	require.NoError(t, tx.InOrgTx(ctx, e.org, func(ctx context.Context) error {
		require.NoError(t, c.CreateConnection(ctx, entity.Connection{ID: j.Connection, OrganizationID: e.org, InstanceID: inst.ID, Name: "GitHub", AdapterKind: entity.AdapterBuiltin, ContractVersion: "1", AccessMode: entity.AccessServiceAccount, Status: entity.ConnectionDraft, RowVersion: 1, CreatedBy: entity.ID(uuid.New()), CreatedAt: e.clock.Now()}))
		j.Scope, err = c.AddScope(ctx, e.org, j.Connection, inst.ID, entity.NewScope{Kind: entity.ScopeRepository, NativeScopeID: repo, DisplayName: repo}, e.clock.Now())
		return err
	}))
	_, err = e.owner.Exec(ctx, "UPDATE connect.connection SET status='active' WHERE id=$1", uuid.UUID(j.Connection))
	require.NoError(t, err)
	first := githubManifest(envelope.ManifestSchemaIdMergeRequests, repo)
	first.Selection.End = false
	first.Selection.NextCursor = &envelope.Cursor{NativeId: "history", ModifiedAt: _t1}
	last := githubManifest(envelope.ManifestSchemaIdMergeRequests, repo)
	last.Selection.Cursor = first.Selection.NextCursor
	src := &repairSource{Connect: e.connect, pages: map[string][]byte{
		"101":         pack(t, first, githubPR(t, "101", repo, "v1", false, nil)),
		"101/history": pack(t, last, mrRecord(t, "mr_revision", "activity/opening", "101", "r1", envelope.MrRevisionV1{MrNativeId: "101", HeadSha: _prHead2, CreatedAt: _t1})),
		"5004": pack(t, ciManifestOf(envelope.SourceProviderGithub, _githubInstance, repo), githubRun(t, "5004", repo, _prHead2, "success", "101"),
			githubJob(t, actionsJob{run: "5004", id: "701", job: "test", fingerprint: _linux, status: "success", attempt: 1, seconds: 60})),
	}}
	jobs, err := riverInsertClient(e.app)
	require.NoError(t, err)
	store := syncrepo.NewRepo(e.app)
	step := func(wantDone bool) {
		t.Helper()
		uc := sync.New(sync.Deps{Connect: src, Repo: store, Tx: tx, Clock: e.clock, Queue: queue.New(jobs), Ingest: e.intake, Rand: func() float64 { return 0 }})
		j.Claim = entity.ID(uuid.New())
		done, err := uc.RepairGitHub(ctx, store, j)
		require.NoError(t, err)
		require.Equal(t, wantDone, done)
	}
	ack := func() {
		t.Helper()
		var id uuid.UUID
		require.NoError(t, e.owner.QueryRow(ctx, "SELECT waiting_receipt FROM sync.github_repair WHERE waiting_receipt IS NOT NULL").Scan(&id))
		require.NoError(t, e.norm.RunBatch(ctx, entity.NormalizeBatchJob{OrganizationID: e.org, ReceiptID: entity.ID(id), ObservedVia: entity.ViaBackfill}, func(context.Context) error { return nil }))
	}
	// Simulate a process dying with a claim, then a late write from the old process.
	stale := j
	stale.Claim = entity.ID(uuid.New())
	require.NoError(t, tx.InOrgTx(ctx, e.org, func(ctx context.Context) error {
		if err := store.SeedRepair(ctx, j); err != nil {
			return err
		}
		_, err := store.ClaimRepair(ctx, &stale, e.clock.Now())
		return err
	}))
	require.Equal(t, entity.RepairListPR, stale.Phase)
	step(false)
	require.Zero(t, src.lists)
	e.clock.Advance(3 * time.Minute)
	step(false)
	require.ErrorContains(t, tx.InOrgTx(ctx, e.org, func(ctx context.Context) error {
		return store.SaveRepair(ctx, stale, nil)
	}), "expired claim")
	e.clock.Advance(2 * time.Minute)
	step(false)
	require.Equal(t, 1, src.lists)
	e.clock.Advance(2 * time.Minute)
	step(false) // First PR manifest page.
	step(false) // Overlapping second manifest page.
	step(false) // PR details.
	step(false) // Still waiting for normalization.
	require.Equal(t, 3, src.lists)
	require.Equal(t, 1, src.fetches)
	e.clock.Advance(31 * time.Minute)
	step(false) // Recover a stalled receipt without fetching the PR again.
	require.Equal(t, 1, src.fetches)
	ack()
	step(false) // PR history continuation.
	ack()
	step(false) // Actions manifest.
	step(false) // Workflow run.
	step(false) // The final receipt also holds completion.
	ack()
	step(true)
	step(true)
	require.Equal(t, 4, src.lists)
	require.Equal(t, 3, src.fetches)
	// All pages in the repository share one deferred area recount.
	var deferred int
	require.NoError(t, e.owner.QueryRow(ctx, "SELECT count(*) FROM river_job WHERE kind='calc.recount' AND args->>'backfill'='true' AND state='scheduled'").Scan(&deferred))
	require.Equal(t, 1, deferred)
	var count int
	require.NoError(t, e.owner.QueryRow(ctx, "SELECT count(*) FROM normalize.ci_run_version WHERE mr_id IS NOT NULL").Scan(&count))
	require.Equal(t, 1, count)
	require.NoError(t, e.owner.QueryRow(ctx, "SELECT count(*) FROM normalize.ci_attempt_version WHERE start_delay_seconds=15 AND queued_duration_seconds IS NULL").Scan(&count))
	require.Equal(t, 1, count)
}
