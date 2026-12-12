package sync

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/rs/zerolog"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_manifestPage = 500
	// _compareBatch bounds the native IDs of one read of current versions from normalize.
	_compareBatch = 500
	// _dirtyDelay lets keys of one reconciliation and of webhooks gather before they are read (TZ 10.6).
	_dirtyDelay = 10 * time.Second
	// _recheckAfter queues the next reconciliation after the objects found are read again and normalized.
	_recheckAfter = time.Minute
	// _maxRounds stops reconciliations in a row that keep finding the same differences, e.g. an object the
	// source lists but never returns.
	_maxRounds = 3
)

var errConflictingManifestItem = errors.New("sync: manifest contains conflicting versions of an object")

// _manifestSchemas are the schemas whose objects a reconciliation compares.
var _manifestSchemas = map[string]string{"tasks": "tasks", "merge_requests": "merge_requests", "ci": "ci_runs", "documents": "documents", "reports": "findings"}

// queueReconcile writes a running reconciliation of a data kind and queues its job in the caller's
// transaction; one already running absorbs the request.
func (u *UseCase) queueReconcile(ctx context.Context, org, conn entity.ID, dataKind string, corr entity.ID, round int, at time.Time) error {
	id, started, err := u.d.Repo.StartReconcile(ctx, org, conn, dataKind, u.d.Clock.Now())
	if err != nil || !started {
		return err
	}
	job := entity.SyncReconcileJob{OrganizationID: org, ConnectionID: conn, DataKind: dataKind, RunID: id, Round: round, CorrelationID: corr}
	return u.d.Queue.EnqueueAt(ctx, job, entity.QueueBulk, at)
}

// tally is what a reconciliation found.
type tally struct {
	expected, observed, missing, changed int
	dirty                                []entity.DirtyKey
	checks                               []entity.ActivityHistoryCheck
	wiki                                 []entity.WikiReconcileScope
	objectsSeen                          map[entity.ObjectKey]entity.ManifestItem
}

// RunReconcile compares the identities and versions of the manifest of the source with the current versions
// of normalize (TZ 12.6, step 3) under the lease of the connection. Without differences the data kind gets
// its watermark, last success and completeness; otherwise the objects go to the set to read again, and
// the next reconciliation checks them.
func (u *UseCase) RunReconcile(ctx context.Context, job entity.SyncReconcileJob, holder string, complete Complete) error {
	org, conn := job.OrganizationID, job.ConnectionID
	if err := u.lease(ctx, org, conn, holder, job.DataKind == "ci"); err != nil {
		return err
	}
	var run entity.ReconcileRun
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var (
			found bool
			err   error
		)
		run, found, err = u.d.Repo.Reconcile(ctx, org, job.RunID)
		if err == nil && (!found || run.Outcome != entity.ReconcileRunning) {
			run.Outcome = ""
		}
		return err
	})
	if err != nil {
		return err
	}
	if run.Outcome == "" {
		return u.finish(ctx, org, conn, holder, complete)
	}
	run.AsOf = u.d.Clock.Now()
	run.StartedAt = run.AsOf
	schema, ok := _manifestSchemas[job.DataKind]
	if !ok {
		return u.closeRun(ctx, job, run, nil, &failure{code: "not_supported", stop: true}, holder, complete)
	}
	scopes, err := u.d.Connect.Scopes(ctx, org, conn)
	if err != nil {
		return err
	}
	t := &tally{}
	matched := false
	for i := range scopes {
		scope := &scopes[i]
		if !reconcileScope(job.DataKind, scope) {
			continue
		}
		matched = true
		wiki := job.DataKind == "documents" && scope.Kind == entity.ScopeWikiSpace
		expected, read := t.expected, t.observed-t.changed
		f, err := u.compare(ctx, org, conn, scope, job.DataKind, schema, holder, t)
		if err != nil {
			return u.releaseBeforeSnooze(ctx, org, conn, holder, err)
		}
		if f != nil {
			var failed *tally
			if job.DataKind == "documents" {
				failed = &tally{}
				for j := range scopes {
					if scopes[j].Active && scopes[j].Kind == entity.ScopeWikiSpace {
						failed.wiki = append(failed.wiki, entity.WikiReconcileScope{ScopeID: scopes[j].ID, Failed: true})
					}
				}
			}
			return u.closeRun(ctx, job, run, failed, f, holder, complete)
		}
		if wiki {
			t.wiki = append(t.wiki, entity.WikiReconcileScope{ScopeID: scope.ID, Expected: t.expected - expected, Read: t.observed - t.changed - read})
		}
	}
	if !matched {
		return u.closeRun(ctx, job, run, nil, &failure{code: "not_supported", stop: true}, holder, complete)
	}
	return u.closeRun(ctx, job, run, t, nil, holder, complete)
}

func reconcileScope(dataKind string, scope *entity.ConnectionScope) bool {
	if !scope.Active {
		return false
	}
	switch dataKind {
	case "documents":
		return scope.Kind == entity.ScopeWikiSpace || scope.Kind == entity.ScopeRepository
	case "reports":
		return scope.Kind == entity.ScopeAnalysisProject
	default:
		return true
	}
}

// compare reads the manifest of one scope page by page and compares it with the versions already collected.
func (u *UseCase) compare(ctx context.Context, org, conn entity.ID, scope *entity.ConnectionScope, dataKind, schema, holder string, t *tally) (*failure, error) {
	area, err := u.d.Normalize.AreaOf(ctx, org, scope.InstanceID, entity.ObjectKind(scope.Kind), scope.NativeScopeID)
	if err != nil && !errors.Is(err, entity.ErrNotFound) {
		return nil, err
	}
	// The first reconciliation that finds the area binds it to the scope: access checks the area in this
	// connection, and listAreas offers it for projects.
	if !area.IsZero() && scope.AreaID == nil {
		if err := u.d.Connect.SetScopeArea(ctx, org, scope.ID, area); err != nil {
			return nil, err
		}
	}
	in := entity.ManifestInput{
		SchemaID: schema, Scope: entity.ScopeRef{Kind: scope.Kind, NativeScopeID: scope.NativeScopeID},
		Period: entity.Period{From: scope.HistoryFrom}, Limit: _manifestPage,
	}
	if dataKind == "documents" {
		in.Period = entity.Period{} // The corpus includes pages last edited before a history cutoff.
	}
	var total *int
	seenCursors := make(map[string]struct{})
	t.objectsSeen = make(map[entity.ObjectKey]entity.ManifestItem)
	expected := t.expected
	for {
		// A full history scan can outlast the initial lease. Reacquire as the same holder before
		// each bounded adapter call, and stop if a different worker has taken the connection.
		if err := u.lease(ctx, org, conn, holder, dataKind == "ci"); err != nil {
			return nil, err
		}
		page, err := u.d.Connect.Manifest(ctx, org, conn, in)
		if err != nil {
			if f, ok := u.classify(err); ok {
				return f, nil
			}
			return nil, err
		}
		if page.TotalCount != nil {
			if total != nil && *total != *page.TotalCount {
				return &failure{code: "invalid_response", stop: true}, nil
			}
			total = page.TotalCount
		}
		for start := 0; start < len(page.Items); start += _compareBatch {
			batch := page.Items[start:min(start+_compareBatch, len(page.Items))]
			err := u.compareBatch(ctx, org, area, scope, dataKind, batch, t)
			if errors.Is(err, errConflictingManifestItem) {
				return &failure{code: "invalid_response", stop: true}, nil
			}
			if err != nil {
				return nil, err
			}
		}
		if page.NextCursor == "" {
			if total != nil {
				missing := *total - (t.expected - expected)
				if missing < 0 {
					return &failure{code: "invalid_response", stop: true}, nil
				}
				t.expected += missing
				t.missing += missing
			}
			return nil, nil
		}
		if _, seen := seenCursors[page.NextCursor]; seen {
			return &failure{code: "invalid_response", stop: true}, nil
		}
		seenCursors[page.NextCursor] = struct{}{}
		in.Cursor = page.NextCursor
	}
}

// compareBatch counts the objects of a page of the manifest. A version of the source is compared with
// source_revision; without one, its time of change with source_updated_at, since the revision is a hash.
// Wiki page restrictions can change independently of both.
func (u *UseCase) compareBatch(ctx context.Context, org, area entity.ID, scope *entity.ConnectionScope, dataKind string, items []entity.ManifestItem, t *tally) error {
	wiki := dataKind == "documents" && scope.Kind == entity.ScopeWikiSpace
	current, err := u.collectedVersions(ctx, org, area, scope, dataKind, items)
	if err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		key := entity.ObjectKey{ObjectKind: it.RecordKind, NativeNS: it.NativeNS, NativeID: it.NativeID}
		if dataKind == "documents" && key.ObjectKind != string(entity.ObjectDocument) {
			continue
		}
		if previous, seen := t.objectsSeen[key]; seen {
			if !sameManifestVersion(previous, *it) {
				return errConflictingManifestItem
			}
			continue
		}
		t.objectsSeen[key] = *it
		t.expected++
		cur, ok := current[key]
		matches := ok && (it.Version != "" && it.Version == cur.Revision ||
			it.Version == "" && (it.UpdatedAt == nil || cur.UpdatedAt != nil && it.UpdatedAt.Equal(*cur.UpdatedAt)))
		if it.TaskContext && dataKind == _dataTasks && key.ObjectKind == string(entity.ObjectTask) {
			matches = matches && cur.TaskContentCollected
		}
		if wiki && it.WikiACLState != "" {
			matches = matches && it.WikiACLState == cur.WikiACLState
		}
		if key.ObjectKind == "task" || key.ObjectKind == "merge_request" {
			t.checks = append(t.checks, entity.ActivityHistoryCheck{ScopeID: scope.ID, Key: key, Matches: matches})
		}
		switch {
		case !ok:
			t.missing++
		case !matches:
			t.observed++
			t.changed++
		default:
			t.observed++
			continue
		}
		t.dirty = append(t.dirty, entity.DirtyKey{
			ScopeID: scope.ID, DataKind: dataKind,
			Object: entity.ObjectKey{ObjectKind: it.RecordKind, NativeNS: it.NativeNS, NativeID: it.NativeID},
		})
	}
	return nil
}

func sameManifestVersion(a, b entity.ManifestItem) bool {
	if a.Version != b.Version || a.WikiACLState != b.WikiACLState || a.TaskContext != b.TaskContext {
		return false
	}
	if a.Version != "" {
		return true
	}
	if a.UpdatedAt == nil || b.UpdatedAt == nil {
		return a.UpdatedAt == nil && b.UpdatedAt == nil
	}
	return a.UpdatedAt.Equal(*b.UpdatedAt)
}

func (u *UseCase) collectedVersions(ctx context.Context, org, area entity.ID, scope *entity.ConnectionScope, dataKind string,
	items []entity.ManifestItem,
) (map[entity.ObjectKey]entity.SyncObjectVersion, error) {
	ids := make([]string, 0, len(items))
	for i := range items {
		ids = append(ids, items[i].NativeID)
	}
	if dataKind == "documents" && scope.Kind == entity.ScopeRepository {
		return u.d.Ingest.CurrentGitDocuments(ctx, org, scope, ids)
	}
	if area.IsZero() {
		return nil, nil
	}
	switch dataKind {
	case "documents":
		return u.d.Normalize.CurrentWikiVersions(ctx, org, area, ids)
	case "reports":
		return u.d.Normalize.CurrentSonarAnalyses(ctx, org, area, ids)
	case "tasks":
		tasks, err := u.d.Normalize.CurrentTasks(ctx, org, area, ids)
		if err != nil {
			return nil, err
		}
		current := make(map[entity.ObjectKey]entity.SyncObjectVersion, len(tasks))
		for _, item := range items {
			if v, ok := tasks[item.NativeID]; ok {
				key := entity.ObjectKey{ObjectKind: item.RecordKind, NativeNS: item.NativeNS, NativeID: item.NativeID}
				// The built-in adapter emits related_tasks even when its task has no
				// links or description. Earlier records omitted both fields.
				current[key] = entity.SyncObjectVersion{Revision: v.ManifestRevision(), UpdatedAt: v.SourceUpdatedAt, TaskContentCollected: len(v.RelatedTasks) > 0}
			}
		}
		return current, nil
	default:
		return u.d.Normalize.CurrentSyncVersions(ctx, org, area, ids)
	}
}

// closeRun records the result of a reconciliation with the state of the data kind in one transaction. A
// refused call of the adapter repeats the reconciliation later, unless it stops the collection.
func (u *UseCase) closeRun(ctx context.Context, job entity.SyncReconcileJob, run entity.ReconcileRun, t *tally, f *failure, holder string,
	complete Complete,
) error {
	org, conn := job.OrganizationID, job.ConnectionID
	now := u.d.Clock.Now()
	run.FinishedAt = &now
	if f != nil && !f.stop {
		at := f.at
		if at.IsZero() {
			at = now.Add(Pause(job.Retry, u.d.Rand()))
		}
		job.Retry++
		u.d.Metrics.CollectionFailed(f.class)
		return u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			if err := u.d.Queue.EnqueueAt(ctx, job, entity.QueueBulk, at); err != nil {
				return err
			}
			return u.end(ctx, org, conn, holder, complete)
		})
	}
	areas, err := u.reconciledAreas(ctx, org, conn, job.DataKind)
	if err != nil {
		return err
	}
	return u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		st, found, err := u.d.Repo.State(ctx, org, conn, job.DataKind)
		if err != nil {
			return err
		}
		if !found {
			st = entity.SyncState{ConnectionID: conn, DataKind: job.DataKind, Phase: entity.SyncIncremental, Completeness: completeUnknown}
		}
		p, err := decode(st.Cursor)
		if err != nil {
			return err
		}
		roundComplete := p.NewRound && st.CheckpointAt != nil && st.LastOutcome != "failed" && st.Phase == entity.SyncIncremental
		recheck := false
		switch {
		case f != nil:
			run.Outcome, run.ReasonCode = entity.ReconcileFailed, f.code
		case roundComplete && t.missing+t.changed == 0:
			run.Outcome = entity.ReconcileComplete
			st.Watermark, st.LastSuccessAt, st.Completeness = &run.AsOf, &now, completeComplete
		case t.missing+t.changed == 0:
			// A manual reconciliation may run between pages. The last page queues a new one.
			run.Outcome, st.Completeness = entity.ReconcileIncomplete, completePartial
		default:
			run.Outcome, st.Completeness, recheck = entity.ReconcileIncomplete, completePartial, true
		}
		if f == nil {
			run.ExpectedCount, run.ObservedCount, run.MissingCount, run.ChangedCount = &t.expected, &t.observed, &t.missing, &t.changed
			if err := u.d.Repo.SaveActivityChecks(ctx, org, run.ID, t.checks); err != nil {
				return err
			}
		}
		if err := u.d.Repo.FinishReconcile(ctx, org, run); err != nil {
			return err
		}
		if t != nil && len(t.wiki) > 0 {
			seq, err := u.d.Tenants.NextSeq(ctx, org)
			if err != nil {
				return err
			}
			if err := u.d.Repo.SaveWikiReconcile(ctx, org, run.ID, seq, t.wiki); err != nil {
				return err
			}
		}
		if err := u.d.Repo.SaveState(ctx, org, st); err != nil {
			return err
		}
		if recheck {
			if err := u.recheck(ctx, job, t, now); err != nil {
				return err
			}
		}
		if err := u.recountAreas(ctx, org, areas, job.CorrelationID); err != nil {
			return err
		}
		if err := u.recountActivity(ctx, org, conn, job.CorrelationID); err != nil {
			return err
		}
		zerolog.Ctx(ctx).Info().Str("connection_id", conn.String()).Str("data_kind", job.DataKind).Str("outcome", run.Outcome).
			Str("reason", run.ReasonCode).Str("correlation_id", job.CorrelationID.String()).Msg("reconciliation finished")
		return u.end(ctx, org, conn, holder, complete)
	})
}

// reconciledAreas are the areas whose series use collection state as a calculation input.
func (u *UseCase) reconciledAreas(ctx context.Context, org, conn entity.ID, dataKind string) ([]entity.ID, error) {
	if dataKind != _dataTasks && dataKind != "ci" && dataKind != "merge_requests" && dataKind != "documents" {
		return nil, nil
	}
	scopes, err := u.d.Connect.Scopes(ctx, org, conn)
	if err != nil {
		return nil, err
	}
	var out []entity.ID
	for i := range scopes {
		if a := scopes[i].AreaID; scopes[i].Active && (dataKind != "documents" || scopes[i].Kind == entity.ScopeWikiSpace) && a != nil && !slices.Contains(out, *a) {
			out = append(out, *a)
		}
	}
	return out, nil
}

func (u *UseCase) recountAreas(ctx context.Context, org entity.ID, areas []entity.ID, corr entity.ID) error {
	for _, area := range areas {
		job := entity.CalcRecountJob{OrganizationID: org, AreaID: area, CorrelationID: corr}
		if err := u.d.Queue.Enqueue(ctx, job, entity.QueueBulk); err != nil {
			return err
		}
	}
	return nil
}

// recheck puts the differences into the set to read again and, after the finished run, queues the next
// reconciliation, up to _maxRounds in a row.
func (u *UseCase) recheck(ctx context.Context, job entity.SyncReconcileJob, t *tally, now time.Time) error {
	org, conn := job.OrganizationID, job.ConnectionID
	if err := u.d.Repo.AddDirtyKeys(ctx, org, conn, t.dirty, now); err != nil {
		return err
	}
	dirty := entity.SyncDirtyJob{OrganizationID: org, ConnectionID: conn}
	if err := u.d.Queue.EnqueueAt(ctx, dirty, entity.QueueBulk, now.Add(_dirtyDelay)); err != nil {
		return err
	}
	if job.Round+1 >= _maxRounds {
		return nil
	}
	return u.queueReconcile(ctx, org, conn, job.DataKind, job.CorrelationID, job.Round+1, now.Add(_recheckAfter))
}
