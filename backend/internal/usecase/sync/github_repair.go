// TEMP github-repair: remove this file after synchronization.
package sync

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/rs/zerolog"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type RepairStore interface {
	SeedRepair(context.Context, entity.GitHubRepair) error
	ClaimRepair(context.Context, *entity.GitHubRepair, time.Time) (bool, error)
	SaveRepair(context.Context, entity.GitHubRepair, []string) error
}

// RepairGitHub reads one bounded page. The journal and cursor always commit together.
// No regular sync watermark, webhook key or scheduled job is consumed by this pass.
func (u *UseCase) RepairGitHub(ctx context.Context, store RepairStore, target entity.GitHubRepair) (bool, error) {
	org, conn := target.Org, target.Connection
	state, err := u.d.Connect.State(ctx, org, conn)
	if errors.Is(err, entity.ErrNotFound) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	c := state.Connection
	now := u.d.Clock.Now()
	if c.Provider != entity.ProviderGitHub || c.AdapterKind != entity.AdapterBuiltin {
		return true, nil
	}
	if c.Status != entity.ConnectionActive || c.SyncPaused || c.PausedUntil != nil && c.PausedUntil.After(now) {
		return false, nil
	}
	n := slices.IndexFunc(state.Scopes, func(s entity.ConnectionScope) bool {
		return s.ID == target.Scope && s.Active && s.Kind == entity.ScopeRepository && s.NativeScopeID == "1409711297"
	})
	if n < 0 {
		return true, nil
	}
	scope := state.Scopes[n]
	var j entity.GitHubRepair
	var done bool
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		j = target
		if err := store.SeedRepair(ctx, j); err != nil {
			return err
		}
		var e error
		done, e = store.ClaimRepair(ctx, &j, now)
		return e
	})
	if done && err == nil {
		zerolog.Ctx(ctx).Info().Str("scope_id", j.Scope.String()).Msg("github repair drained, verify results and remove temporary worker")
	}
	if err != nil || j.Phase == 0 {
		return done, err
	}
	if j.Waiting != nil {
		// A previous worker may have died after committing the receipt. River coalesces active retries.
		return false, u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			j.Ready = now.Add(30 * time.Minute)
			j.Retry++
			j.Reason = "normalization_pending"
			job := entity.NormalizeBatchJob{OrganizationID: org, ReceiptID: *j.Waiting, ObservedVia: entity.ViaBackfill}
			if err := u.d.Queue.Enqueue(ctx, job, entity.QueueBulk); err != nil {
				return err
			}
			return store.SaveRepair(ctx, j, nil)
		})
	}
	holder := j.Claim.String()
	if err := u.lease(ctx, org, conn, holder, j.Phase >= entity.RepairListCI); err != nil {
		return false, u.retryRepair(ctx, store, j, "", err, nil)
	}
	ref := entity.ScopeRef{Kind: scope.Kind, NativeScopeID: scope.NativeScopeID}
	schema, kind := "merge_requests", "merge_request"
	if j.Phase >= entity.RepairListCI {
		schema, kind = "ci_runs", "ci_run"
	}
	if j.Phase == entity.RepairListPR || j.Phase == entity.RepairListCI {
		return false, u.listRepair(ctx, store, j, ref, scope.HistoryFrom, schema, kind)
	}
	return false, u.fetchRepair(ctx, store, j, ref, schema, kind)
}

func (u *UseCase) listRepair(ctx context.Context, store RepairStore, j entity.GitHubRepair, ref entity.ScopeRef, from *time.Time, schema, kind string) error {
	org, conn, holder := j.Org, j.Connection, j.Claim.String()
	now := u.d.Clock.Now()
	page, err := u.d.Connect.Manifest(ctx, org, conn, entity.ManifestInput{SchemaID: schema, Scope: ref, Period: entity.Period{From: from}, Limit: _manifestPage, Cursor: j.Cursor.List})
	if err != nil {
		return u.retryRepair(ctx, store, j, holder, err, nil)
	}
	ids := make([]string, 0, len(page.Items))
	for _, item := range page.Items {
		if item.RecordKind != kind || item.NativeNS != "" || item.NativeID == "" {
			return u.retryRepair(ctx, store, j, holder, nil, &failure{code: "invalid_manifest"})
		}
		ids = append(ids, item.NativeID)
	}
	if len(ids) == 0 && j.Cursor.List == "" || page.NextCursor != "" && page.NextCursor == j.Cursor.List {
		return u.retryRepair(ctx, store, j, holder, nil, &failure{code: "empty_or_stalled_manifest"})
	}
	j.Cursor.List, j.Finished = page.NextCursor, page.NextCursor == ""
	j.Ready, j.Retry = now, 0
	return u.finish(ctx, org, conn, holder, func(ctx context.Context) error { return store.SaveRepair(ctx, j, ids) })
}

func (u *UseCase) fetchRepair(ctx context.Context, store RepairStore, j entity.GitHubRepair, ref entity.ScopeRef, schema, kind string) error {
	org, conn, holder := j.Org, j.Connection, j.Claim.String()
	now := u.d.Clock.Now()
	key := entity.ObjectKey{ObjectKind: kind, NativeID: j.NativeID}
	in := entity.FetchInput{SchemaID: schema, Scope: ref, Limit: u.d.PageSize, Cursor: j.Cursor.Page, ObjectKeys: []entity.ObjectKey{key}}
	p, sel, f, err := u.fetch(ctx, org, conn, j.Scope, holder, in)
	if err != nil || f != nil {
		return u.retryRepair(ctx, store, j, holder, err, f)
	}
	seen := j.Cursor.Seen || slices.ContainsFunc(p.Records, func(r entity.IngestRecord) bool { return r.Kind == kind && r.NativeID == j.NativeID })
	if sel.End && !seen {
		return u.retryRepair(ctx, store, j, holder, nil, &failure{code: "missing_object"})
	}
	if j.Phase == entity.RepairCI && len(sel.Truncated) > 0 {
		return u.retryRepair(ctx, store, j, holder, nil, &failure{code: "truncated_ci"})
	}
	p.ObservedVia = entity.ViaBackfill
	j.Cursor.Seen, j.Cursor.Page = seen, sourceCursor(sel.NextCursor)
	j.Ready, j.Retry, j.Finished, j.Incomplete = now, 0, sel.End, len(sel.Truncated) > 0 || !completeHistoryPage(p)
	return u.withPageIntake(ctx, org, func(ctx context.Context, record pageRecorder) error {
		rc, err := record(p)
		if err != nil {
			return err
		}
		if rc.Status != entity.ReceiptAccepted && rc.Status != entity.ReceiptDuplicate {
			return errors.New("github repair: intake did not accept page")
		}
		next := j
		if rc.Status != entity.ReceiptDuplicate && (rc.AcceptedCount > 0 || p.HasScanManifest) {
			next.Waiting = &rc.ID
			next.Ready = now.Add(30 * time.Minute)
		}
		if err := store.SaveRepair(ctx, next, nil); err != nil {
			return err
		}
		return u.end(ctx, org, conn, holder, nil)
	})
}

func (u *UseCase) retryRepair(ctx context.Context, store RepairStore, j entity.GitHubRepair, holder string, err error, f *failure) error {
	now := u.d.Clock.Now()
	if f == nil {
		f, _ = u.classify(err)
	}
	if f == nil {
		f = &failure{code: "source_unavailable"}
		if later, ok := errors.AsType[*entity.RetryLaterError](err); ok {
			f.code, f.at = "busy", later.At
		}
	}
	j.Reason = f.code
	if j.Cursor.Page != nil && j.Retry >= 2 && (f.code == "invalid_response" || f.code == "invalid_request") {
		// A continuation may have expired while waiting for GitHub.
		j.Cursor = entity.RepairCursor{}
	}
	j.Ready = now.Add(time.Minute << min(j.Retry, 6))
	if f.stop {
		j.Ready = now.Add(time.Hour)
	}
	if !f.at.IsZero() {
		j.Ready = f.at.Add(time.Second)
	}
	if ae, ok := errors.AsType[*entity.AdapterError](err); ok && ae.RetryAfter > 0 && now.Add(ae.RetryAfter).After(j.Ready) {
		j.Ready = now.Add(ae.RetryAfter + time.Second)
	}
	if j.Reason == entity.SourceRateLimited || f.stop {
		j.BlockedUntil = j.Ready
	}
	j.Retry++
	zerolog.Ctx(ctx).Warn().Str("native_id", j.NativeID).Str("reason", j.Reason).Time("retry_at", j.Ready).Msg("github repair deferred")
	return u.d.Tx.InOrgTx(ctx, j.Org, func(ctx context.Context) error {
		if err := store.SaveRepair(ctx, j, nil); err != nil {
			return err
		}
		if holder == "" {
			return nil
		}
		return u.end(ctx, j.Org, j.Connection, holder, nil)
	})
}
