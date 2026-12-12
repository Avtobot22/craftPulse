package gitlab

import (
	"context"
	"net/url"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func (a *Adapter) Snapshot(ctx context.Context, call adaptersdk.Call, in adaptersdk.SnapshotRequest) (adaptersdk.RepositorySnapshot, error) {
	s, err := a.bound(ctx, call)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	n, err := scopeID(adaptersdk.ScopeRef{Kind: "repository", NativeScopeId: in.Repository})
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	p, err := s.project(ctx, n)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	if in.Sha == nil {
		return adaptersdk.ListRevisions(ctx, func(ctx context.Context, path string, dst any) error { return s.get(ctx, "cloud_revisions", path, dst) }, projectPath(n), p.DefaultBranch, in.Since, in.KnownHeads, false)
	}
	resp, err := s.requestURL(ctx, "cloud_archive", "/api/v4/"+projectPath(n)+"/repository/archive.tar.gz", url.Values{"sha": {*in.Sha}, "include_lfs_blobs": {"false"}}, "application/octet-stream", adaptersdk.SnapshotLimit)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	defer resp.Body.Close()
	return adaptersdk.ReadSnapshot(resp.Body)
}
