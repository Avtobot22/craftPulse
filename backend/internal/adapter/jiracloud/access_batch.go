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

// Jira bulk fetch accepts 100 IDs. Read-after-write reconciliation is
// limited to 50 IDs per JQL search, including when only IDs are returned.
const (
	_bulkIssues      = 100
	_reconcileIssues = 50
)

func taskBatchIDs(items []adaptersdk.AccessItem) ([]string, bool) {
	if len(items) < 2 || len(items) > _bulkIssues {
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
	read, _ := json.Marshal(map[string]any{"issueIdsOrKeys": unique, "fields": []string{"id"}})
	var objects accessIssues
	var readErr error
	var checks sync.WaitGroup
	checks.Go(func() {
		readErr = u.request(ctx, http.MethodPost, "access_issues", _api+"issue/bulkfetch", read, &objects)
	})

	// Keep each search bound to its own subset. A partial response must
	// neither grant access nor turn a failed check into a confirmed denial.
	searches := make([]visibilitySearch, 0, 2)
	for chunk := range slices.Chunk(unique, _reconcileIssues) {
		searches = append(searches, visibilitySearch{ids: chunk})
	}
	for i := range searches {
		checks.Go(func() { searches[i].run(ctx, u) })
	}
	checks.Wait()

	readIDs, readOK := objects.ids(unique)
	byID := make(map[string]adaptersdk.AccessDecision, len(unique))
	for _, search := range searches {
		err := errors.Join(readErr, search.err)
		for _, id := range search.ids {
			if ctx.Err() == nil && err == nil && readOK && search.visible != nil {
				byID[id] = visibilityDecision(readIDs[id] && search.visible[id])
			} else {
				byID[id] = accessDecision(adaptersdk.AccessDecisionDecisionUnknown, accessFailure(ctx, err, _revocationUnverified))
			}
		}
	}
	for i, id := range ids {
		out[i] = byID[id]
	}
}

type visibilitySearch struct {
	ids     []string
	visible map[string]bool
	err     error
}

func (s *visibilitySearch) run(ctx context.Context, u accessUser) {
	numbers := make([]int64, len(s.ids))
	for i, id := range s.ids {
		numbers[i], _ = numericID(id)
	}
	body, _ := json.Marshal(map[string]any{"jql": "id in (" + strings.Join(s.ids, ",") + ")", "reconcileIssues": numbers, "fields": []string{"id"}, "maxResults": len(s.ids)})
	var reply accessIssues
	s.err = u.request(ctx, http.MethodPost, "access_issue_visibility", _api+"search/jql", body, &reply)
	if s.err == nil && reply.IsLast != nil && *reply.IsLast && reply.NextPage == "" {
		if found, ok := reply.ids(s.ids); ok {
			s.visible = found
		}
	}
}
