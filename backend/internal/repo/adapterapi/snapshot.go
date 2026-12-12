package adapterapi

import (
	"context"
	"net/http"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (c *Caller) Snapshot(ctx context.Context, t entity.AdapterTarget, native, sha string, since *time.Time, heads []string) (entity.Snapshot, error) {
	var out entity.Snapshot
	cl, err := c.prepare(ctx, t, entity.OpFetch)
	if err != nil {
		return out, err
	}
	var known *[]string
	if len(heads) > 0 {
		known = &heads
	}
	resp, cancel, err := c.send(ctx, cl, http.StatusOK, func(ctx context.Context) (*http.Response, error) {
		return cl.gen.RepositorySnapshot(ctx, cl.conn, &RepositorySnapshotParams{XCraftpulseOrganization: cl.org, XCraftpulseContractVersion: cl.ver, XCorrelationId: cl.corrID}, SnapshotRequest{Repository: native, Sha: optString(sha), Since: since, KnownHeads: known}, cl.authorize)
	})
	if err != nil {
		return out, err
	}
	defer cancel()
	defer resp.Body.Close()
	var data RepositorySnapshot
	if err := decodeJSON(resp, &data); err != nil {
		return out, c.record(t, cl.op, err)
	}
	if data.Archive != nil {
		out.Archive = *data.Archive
	}
	for _, r := range data.Revisions {
		if !entity.ValidGitSHA(r.Sha) || !r.Kind.Valid() || len(r.Ref) > 1024 {
			return out, violation("invalid repository revision")
		}
		out.Revisions = append(out.Revisions, entity.CloudRevision{SHA: r.Sha, Ref: r.Ref, Kind: string(r.Kind)})
	}
	if (sha != "") != (len(out.Archive) > 0) {
		return out, violation("missing or unexpected archive")
	}
	return out, c.record(t, cl.op, nil)
}
