package github

import (
	"context"
	"net/http"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func (a *Adapter) Snapshot(ctx context.Context, call adaptersdk.Call, in adaptersdk.SnapshotRequest) (adaptersdk.RepositorySnapshot, error) {
	s, err := a.bound(ctx, call)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	repo, err := s.repository(ctx, adaptersdk.ScopeRef{Kind: "repository", NativeScopeId: in.Repository})
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	if in.Sha == nil {
		return adaptersdk.ListRevisions(ctx, func(ctx context.Context, path string, dst any) error { return s.get(ctx, "cloud_revisions", path, dst) }, repo.path(), repo.DefaultBranch, in.Since, in.KnownHeads, true)
	}
	req, err := s.newRequest(ctx, http.MethodGet, repo.path()+"/tarball/"+*in.Sha, http.NoBody)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	resp, err := s.client.DoGitHubArtifact(req, adaptersdk.SnapshotLimit)
	if err != nil {
		return adaptersdk.RepositorySnapshot{}, err
	}
	defer resp.Body.Close()
	return adaptersdk.ReadSnapshot(resp.Body)
}
