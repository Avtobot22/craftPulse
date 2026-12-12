package sync

import (
	"context"
	"slices"

	"github.com/rs/zerolog"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// _dirtyBatch bounds the keys one run reads; more keys queue the next run.
const _dirtyBatch = 200

// Jira reads issue state and changelog through separate requests for each issue.
// Commit a small batch before the worker deadline and continue with the rest.
const _jiraDirtyBatch = 5

// dirtyGroup is the keys of one scope read with one data kind.
type dirtyGroup struct {
	scope    *entity.ConnectionScope
	dataKind string
	keys     []entity.DirtyKey
}

// RunDirty reads again the objects in the set of a connection under its lease, with every schema of their
// data kind, so a task comes with its history. The pages and the deletion of the keys read commit together;
// a key added after the read started stays for the next run (TZ 12.5.3).
func (u *UseCase) RunDirty(ctx context.Context, job entity.SyncDirtyJob, holder string, complete Complete) error {
	org, conn := job.OrganizationID, job.ConnectionID
	if err := u.lease(ctx, org, conn, holder, false); err != nil {
		return err
	}
	started := u.d.Clock.Now()
	var keys []entity.DirtyKey
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		keys, err = u.d.Repo.DirtyKeys(ctx, org, conn, _dirtyBatch)
		return err
	})
	if err != nil {
		return err
	}
	if len(keys) == 0 {
		return u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			return u.finishDirty(ctx, org, conn, holder, complete)
		})
	}
	state, err := u.d.Connect.State(ctx, org, conn)
	if err != nil {
		return err
	}
	keys = dirtyKeysForRun(state.Connection, keys)
	var pages []*entity.PreparedPackage
	for _, g := range groups(keys, state.Scopes) {
		read, f, err := u.readGroup(ctx, job, holder, g)
		if err != nil {
			return err
		}
		if f != nil {
			return u.failDirty(ctx, job, f, holder, complete)
		}
		pages = append(pages, read...)
	}
	hashes := make([][]byte, len(keys))
	for i := range keys {
		hashes[i] = keys[i].Hash
	}
	return u.withPageIntake(ctx, org, func(ctx context.Context, record pageRecorder) error {
		for _, p := range pages {
			if _, err := record(p); err != nil {
				return err
			}
		}
		if err := u.d.Repo.DeleteDirtyKeys(ctx, org, conn, hashes, started); err != nil {
			return err
		}
		return u.finishDirty(ctx, org, conn, holder, complete)
	})
}

func dirtyKeysForRun(connection entity.Connection, keys []entity.DirtyKey) []entity.DirtyKey {
	if connection.Provider == entity.ProviderJiraCloud && connection.AdapterKind == entity.AdapterBuiltin {
		return keys[:min(len(keys), _jiraDirtyBatch)]
	}
	// GitHub re-reads each PR or workflow run with its full history. A batch
	// of up to 200 cannot commit before the worker deadline.
	if connection.Provider == entity.ProviderGitHub && connection.AdapterKind == entity.AdapterBuiltin {
		return keys[:min(1, len(keys))]
	}
	return keys
}

func (u *UseCase) finishDirty(ctx context.Context, org, conn entity.ID, holder string, complete Complete) error {
	// A webhook can add keys even for a small batch, while its enqueue is absorbed by this job.
	if err := u.end(ctx, org, conn, holder, complete); err != nil {
		return err
	}
	remaining, err := u.d.Repo.CountDirtyKeys(ctx, org, conn)
	if err != nil || remaining == 0 {
		return err
	}
	return u.d.Queue.Enqueue(ctx, entity.SyncDirtyJob{OrganizationID: org, ConnectionID: conn}, entity.QueueBulk)
}

// groups puts the keys by scope and data kind; a key of a scope no longer collected goes alone and is
// deleted without a read.
func groups(keys []entity.DirtyKey, scopes []entity.ConnectionScope) []dirtyGroup {
	var out []dirtyGroup
	for i := range keys {
		k := keys[i]
		j := slices.IndexFunc(out, func(g dirtyGroup) bool { return g.scope != nil && g.scope.ID == k.ScopeID && g.dataKind == k.DataKind })
		if j >= 0 {
			out[j].keys = append(out[j].keys, k)
			continue
		}
		s := slices.IndexFunc(scopes, func(s entity.ConnectionScope) bool { return s.ID == k.ScopeID && s.Active })
		if s < 0 {
			continue
		}
		out = append(out, dirtyGroup{scope: &scopes[s], dataKind: k.DataKind, keys: []entity.DirtyKey{k}})
	}
	return out
}

func (u *UseCase) readGroup(ctx context.Context, job entity.SyncDirtyJob, holder string, g dirtyGroup) ([]*entity.PreparedPackage, *failure, error) {
	org, conn := job.OrganizationID, job.ConnectionID
	var pages []*entity.PreparedPackage
	for _, schema := range _schemas[g.dataKind] {
		for start := 0; start < len(g.keys); start += u.d.PageSize {
			batch := g.keys[start:min(start+u.d.PageSize, len(g.keys))]
			objects := make([]entity.ObjectKey, len(batch))
			for i := range batch {
				objects[i] = batch[i].Object
			}
			in := entity.FetchInput{
				SchemaID: schema, Scope: entity.ScopeRef{Kind: g.scope.Kind, NativeScopeID: g.scope.NativeScopeID},
				Limit: u.d.PageSize, ObjectKeys: objects,
			}
			seen := make(map[entity.SourceCursor]struct{})
			for {
				// Dirty jobs select keys under the connection lease. A GitHub
				// CI key also needs the Actions lease. Both belong to this job.
				if err := u.lease(ctx, org, conn, holder, g.dataKind == "ci"); err != nil {
					return nil, nil, u.releaseBeforeSnooze(ctx, org, conn, holder, err)
				}
				page, selection, f, err := u.fetch(ctx, org, conn, g.scope.ID, holder, in)
				if err != nil || f != nil {
					return nil, f, err
				}
				page.ObservedVia = entity.ViaReconcile
				pages = append(pages, page)
				if selection.End {
					break
				}
				next := sourceCursor(selection.NextCursor)
				key := entity.SourceCursor{NativeID: next.NativeID, ModifiedAt: next.ModifiedAt.UTC()}
				if _, repeated := seen[key]; repeated {
					return nil, &failure{code: "invalid_response", class: "invalid_response", backoff: true}, nil
				}
				seen[key] = struct{}{}
				in.Cursor = next
			}
		}
	}
	return pages, nil, nil
}

// failDirty keeps the keys and repeats the read later; auth and an unsupported adapter leave it to the
// next reconciliation.
func (u *UseCase) failDirty(ctx context.Context, job entity.SyncDirtyJob, f *failure, holder string, complete Complete) error {
	org, conn := job.OrganizationID, job.ConnectionID
	u.d.Metrics.CollectionFailed(f.class)
	zerolog.Ctx(ctx).Warn().Str("connection_id", conn.String()).Str("operation", "fetch").Str("reason", f.code).Int("retry", job.Retry).
		Bool("stopped", f.stop).Msg("read of the set of a connection failed")
	retry := job
	retry.Retry++
	at := f.at
	if at.IsZero() {
		at = u.d.Clock.Now().Add(Pause(job.Retry, u.d.Rand()))
	}
	return u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		if err := u.end(ctx, org, conn, holder, complete); err != nil {
			return err
		}
		if f.stop {
			return nil
		}
		return u.d.Queue.EnqueueAt(ctx, retry, entity.QueueBulk, at)
	})
}
