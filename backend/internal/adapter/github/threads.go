package github

import (
	"context"
	"net/http"
)

type threadPage struct {
	TotalCount *int
	Nodes      []struct {
		ID         string
		IsResolved *bool
	}
	PageInfo struct {
		HasNextPage *bool
		EndCursor   string
	}
}

const _threadQuery = `query($owner:String!, $name:String!, $number:Int!, $cursor:String!) {
 repository(owner:$owner, name:$name) {
  pullRequest(number:$number) {
   headRefOid baseRefOid
   reviewThreads(first:100, after:$cursor) { totalCount nodes { id isResolved } pageInfo { hasNextPage endCursor } }
  }
 }
}`

// An unavailable, inconsistent or truncated connection is unknown, never zero.
func (s source) threadCounts(ctx context.Context, owner, name string, p *pull, page *threadPage) (total, unresolved int, complete bool, limit error) {
	if page == nil || page.TotalCount == nil || *page.TotalCount < 0 || *page.TotalCount > 3000 {
		return 0, 0, false, nil
	}
	total = *page.TotalCount
	seen := map[string]bool{}
	for {
		if page == nil || page.TotalCount == nil || *page.TotalCount != total || page.PageInfo.HasNextPage == nil {
			return 0, 0, false, nil
		}
		for _, node := range page.Nodes {
			if node.ID == "" || seen[node.ID] || node.IsResolved == nil {
				return 0, 0, false, nil
			}
			seen[node.ID] = true
			if !*node.IsResolved {
				unresolved++
			}
		}
		if !*page.PageInfo.HasNextPage {
			return total, unresolved, len(seen) == total, nil
		}
		if len(page.Nodes) == 0 || len(seen) >= total || page.PageInfo.EndCursor == "" {
			return 0, 0, false, nil
		}
		vars := map[string]any{"owner": owner, "name": name, "number": p.Number, "cursor": page.PageInfo.EndCursor}
		var next ownerPage
		if err := s.sendJSON(ctx, "review_threads", http.MethodPost, "/graphql", map[string]any{"query": _threadQuery, "variables": vars}, &next); err != nil || len(next.Errors) > 0 {
			return 0, 0, false, next.rateLimit(err)
		}
		pr := &next.Data.Repository.PullRequest
		if pr.HeadRefOid != p.Head.SHA || pr.BaseRefOid != p.Base.SHA {
			return 0, 0, false, nil
		}
		page = pr.ReviewThreads
	}
}
