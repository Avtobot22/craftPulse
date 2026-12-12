package jiracloud

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

// Jira accepts up to 50 issues to reconcile in one enhanced search.
func taskBatchIDs(items []adaptersdk.AccessItem) ([]string, bool) {
	if len(items) < 2 || len(items) > 50 {
		return nil, false
	}
	ids := make([]string, len(items))
	for i, item := range items {
		if item.ItemKind != adaptersdk.AccessItemItemKindObject || item.ObjectKind == nil || *item.ObjectKind != adaptersdk.AccessItemObjectKindTask || item.AreaKind != nil || item.NativeNs != "" {
			return nil, false
		}
		if _, ok := numericID(item.NativeId); !ok {
			return nil, false
		}
		ids[i] = item.NativeId
	}
	return ids, true
}

type accessIssues struct {
	Issues []struct {
		ID string `json:"id"`
	} `json:"issues"`
	IsLast   *bool  `json:"isLast"`
	NextPage string `json:"nextPageToken"`
}

func (r accessIssues) ids(requested []string) (map[string]bool, bool) {
	found := make(map[string]bool, len(r.Issues))
	for _, issue := range r.Issues {
		if !slices.Contains(requested, issue.ID) || found[issue.ID] {
			return nil, false
		}
		found[issue.ID] = true
	}
	return found, r.Issues != nil
}

func (u accessUser) checkTaskBatch(ctx context.Context, ids []string, out []adaptersdk.AccessDecision) {
	unique := slices.Clone(ids)
	slices.Sort(unique)
	unique = slices.Compact(unique)
	numbers := make([]int64, len(unique))
	for i, id := range unique {
		numbers[i], _ = numericID(id)
	}
	read, _ := json.Marshal(map[string]any{"issueIdsOrKeys": unique, "fields": []string{"id"}})
	search, _ := json.Marshal(map[string]any{"jql": "id in (" + strings.Join(unique, ",") + ")", "reconcileIssues": numbers, "fields": []string{"id"}, "maxResults": len(unique)})
	var objects, visible accessIssues
	var readErr, searchErr error
	var checks sync.WaitGroup
	checks.Go(func() {
		readErr = u.request(ctx, http.MethodPost, "access_issues", _api+"issue/bulkfetch", read, &objects)
	})
	checks.Go(func() {
		searchErr = u.request(ctx, http.MethodPost, "access_issue_visibility", _api+"search/jql", search, &visible)
	})
	checks.Wait()
	err := errors.Join(readErr, searchErr)
	readIDs, readOK := objects.ids(unique)
	visibleIDs, visibleOK := visible.ids(unique)
	complete := ctx.Err() == nil && err == nil && readOK && visibleOK && visible.IsLast != nil && *visible.IsLast && visible.NextPage == ""
	for i, id := range ids {
		if complete {
			out[i] = visibilityDecision(readIDs[id] && visibleIDs[id])
		} else {
			out[i] = accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, _revocationUnverified))
		}
	}
}
