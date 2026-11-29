package app

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	syncrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/sync"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/queue"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/sync"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
	pg "github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

type sourceReconcileAdapter struct {
	sync.Connect
	packages map[string][]byte
	schema   string
	items    []entity.ManifestItem
	fault    bool
}

func (a *sourceReconcileAdapter) Fetch(_ context.Context, _, _ entity.ID, in entity.FetchInput) (io.ReadCloser, error) {
	if a.fault {
		return nil, &entity.AdapterError{Class: entity.CallSource, Code: "unavailable"}
	}
	return io.NopCloser(bytes.NewReader(a.packages[in.SchemaID])), nil
}

func (a *sourceReconcileAdapter) Manifest(_ context.Context, _, _ entity.ID, in entity.ManifestInput) (entity.ManifestPage, error) {
	if in.SchemaID != a.schema {
		return entity.ManifestPage{}, fmt.Errorf("unexpected reconciliation schema: %s", in.SchemaID)
	}
	if in.Cursor == "" && len(a.items) > 1 {
		return entity.ManifestPage{Items: a.items[:1], NextCursor: "second", TotalCount: new(len(a.items))}, nil
	}
	items := a.items
	if in.Cursor == "second" {
		items = items[1:]
	}
	return entity.ManifestPage{Items: items, TotalCount: new(len(a.items))}, nil
}

func TestSync_ReconcileSonarAndGitAfterRecovery(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		provider entity.Provider
		scope    entity.ScopeKind
		instance string
		nativeID string
		kind     string
		schema   string
	}{
		{entity.ProviderSonarQube, entity.ScopeAnalysisProject, _sonarInstance, "orders", "reports", "findings"},
		{entity.ProviderGit, entity.ScopeRepository, "git.example", "git.example/orders", "documents", "documents"},
	} {
		t.Run(string(tc.provider), func(t *testing.T) {
			t.Parallel()
			e := newNormalizeEnv(t)
			conn, _ := e.sourceScope(t, tc.provider, tc.instance, tc.scope, tc.nativeID)
			adapter := &sourceReconcileAdapter{Connect: e.connect, packages: make(map[string][]byte), schema: tc.schema}
			jobs, err := riverInsertClient(e.app)
			require.NoError(t, err)
			metrics, err := newSyncMetrics(e.reg)
			require.NoError(t, err)
			q := queue.New(jobs)
			reader := sync.New(sync.Deps{
				Repo: syncrepo.NewRepo(e.app), Tenants: platform.NewRepo(e.app), Connect: adapter, Ingest: e.uc, Normalize: e.norm,
				Queue: q, Tx: persistent.NewTransactor(e.app), Metrics: metrics, Clock: e.clock, Rand: func() float64 { return 0 },
			})
			runner := jobRunner{owner: e.owner, clock: e.clock, sync: reader, norm: e.norm}
			enqueue := func() {
				t.Helper()
				require.NoError(t, pg.InOrgTx(t.Context(), e.app, uuid.UUID(e.orgID), func(ctx context.Context) error {
					return q.Enqueue(ctx, entity.SyncPageJob{OrganizationID: e.orgID, ConnectionID: conn, DataKind: tc.kind}, entity.QueueBulk)
				}))
			}
			status := func() (entity.SyncStatus, entity.SyncDataKindStatus) {
				t.Helper()
				st, err := reader.Status(t.Context(), e.orgID, conn)
				require.NoError(t, err)
				require.Len(t, st.DataKinds, 1)
				return st, st.DataKinds[0]
			}
			complete := func() time.Time {
				t.Helper()
				st, kind := status()
				require.NotNil(t, st.LastReconcile)
				require.Equal(t, entity.ReconcileComplete, st.LastReconcile.Outcome, st.LastReconcile.ReasonCode)
				assert.Equal(t, new(len(adapter.items)), st.LastReconcile.ExpectedCount)
				assert.Equal(t, new(len(adapter.items)), st.LastReconcile.ObservedCount)
				assert.Equal(t, new(0), st.LastReconcile.MissingCount)
				assert.Equal(t, new(0), st.LastReconcile.ChangedCount)
				assert.Equal(t, "succeeded", kind.LastOutcome)
				assert.Empty(t, kind.LastErrorCode)
				require.NotNil(t, kind.LastSuccessAt)
				return *kind.LastSuccessAt
			}

			prepare := func(changed bool) {
				t.Helper()
				if tc.provider == entity.ProviderSonarQube {
					for _, schema := range []envelope.ManifestSchemaId{envelope.ManifestSchemaIdJunit, envelope.ManifestSchemaIdCoverage} {
						manifest := manifestOf(schema, envelope.SourceProviderSonarqube, tc.instance, tc.nativeID)
						manifest.Area.Kind = envelope.AreaRefKindAnalysisProject
						adapter.packages[string(schema)] = pack(t, manifest)
					}
					id, at := "analysis-1", e.clock.Now()
					if changed {
						id = "analysis-2"
					}
					adapter.items = append(adapter.items, entity.ManifestItem{RecordKind: "report_file", NativeNS: tc.nativeID, NativeID: id, UpdatedAt: &at})
					adapter.packages["findings"] = sonarPage(t, tc.nativeID, id, _reportSHA, at, _sonarIssues)
					return
				}
				manifest := manifestOf(envelope.ManifestSchemaIdDocuments, envelope.SourceProviderGit, tc.instance, tc.nativeID)
				manifest.Area.Kind = envelope.AreaRefKindRepository
				rev, head := strings.Repeat("a", 40), strings.Repeat("b", 40)
				if changed {
					rev, head = strings.Repeat("c", 40), strings.Repeat("d", 40)
				}
				manifest.ReadId = &head
				adapter.items = []entity.ManifestItem{
					{RecordKind: "document", NativeNS: tc.nativeID, NativeID: "README.md", Version: rev},
					{RecordKind: "document", NativeNS: tc.nativeID, NativeID: "guide.md", Version: strings.Repeat("e", 40)},
				}
				var records []*envelope.Record
				for i := range adapter.items {
					item := &adapter.items[i]
					doc := envelope.DocumentV1{
						ContainerNativeId: tc.nativeID, Path: &item.NativeID, CommitSha: &head, VersionRef: item.Version,
						UpdatedAt: new(e.clock.Now()), AclState: envelope.DocumentV1AclStateKnown, DocFormat: envelope.DocumentV1DocFormatMarkdown,
					}
					if changed && item.NativeID == "guide.md" {
						continue // The incremental fetch returns only the modified document.
					}
					records = append(records, mrRecord(t, "document", item.NativeID, item.NativeNS, item.Version, doc))
				}
				adapter.packages["documents"] = pack(t, manifest, records...)
			}
			prepare(false)
			enqueue()
			runner.settle(t)
			before := complete()
			e.clock.Advance(time.Second)
			adapter.fault = true
			enqueue()
			pending := runner.next(t)
			require.NotNil(t, pending)
			require.Equal(t, entity.KindSyncPage, pending.kind)
			require.NoError(t, runner.run(t, pending))
			_, failed := status()
			assert.Equal(t, "failed", failed.LastOutcome)
			assert.Equal(t, "unavailable", failed.LastErrorCode)
			assert.Equal(t, &before, failed.LastSuccessAt)
			require.NotNil(t, failed.LastAttemptAt)
			adapter.fault = false
			prepare(true)
			runner.settle(t)
			recovered := complete()
			assert.True(t, recovered.After(*failed.LastAttemptAt))
			e.clock.Advance(time.Second)
			enqueue()
			runner.settle(t)
			assert.True(t, complete().After(recovered), "replaying the same packages preserves a clean reconciliation")
			_, kind := status()
			assert.Equal(t, "complete", kind.Completeness)
			assert.Zero(t, count(t, t.Context(), e.owner, "SELECT count(*) FROM sync.wiki_reconcile_scope"))
		})
	}
}
