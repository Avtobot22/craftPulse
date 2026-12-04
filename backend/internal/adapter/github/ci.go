package github

import (
	"cmp"
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type workflowRun struct {
	coordinate
	WorkflowID int64      `json:"workflow_id"`
	Name       string     `json:"name"`
	HeadBranch string     `json:"head_branch"`
	HeadSHA    string     `json:"head_sha"`
	Event      string     `json:"event"`
	Status     string     `json:"status"`
	Conclusion *string    `json:"conclusion"`
	Attempt    int        `json:"run_attempt"`
	StartedAt  *time.Time `json:"run_started_at"`
	CreatedAt  *time.Time `json:"created_at"`
	Repository repository `json:"repository"`
	Pulls      []struct {
		ID   int64  `json:"id"`
		Base branch `json:"base"`
	} `json:"pull_requests"`
}

func (c coordinate) nativeID() int64 { return c.ID }

func (r workflowRun) pullID(repoID int64) *string {
	// A run can list several PRs for a commit. Only a unique same-repository link is evidence.
	var found int64
	for _, p := range r.Pulls {
		if p.ID <= 0 || p.Base.Repo.ID != repoID {
			continue
		}
		if found != 0 && found != p.ID {
			return nil
		}
		found = p.ID
	}
	if found == 0 {
		return nil
	}
	return optional(id(found))
}

func runsPath(repo repository) string { return repo.path() + "/actions/runs" }

func (s source) selectRuns(ctx context.Context, repo repository, period adaptersdk.Period, cursor *adaptersdk.Cursor, limit int) ([]coordinate, error) {
	var after coordinate
	if cursor != nil {
		n, ok := numeric(cursor.NativeId)
		if !ok && cursor.NativeId != "" {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "invalid GitHub workflow run cursor")
		}
		after = coordinate{ID: n, UpdatedAt: cursor.ModifiedAt}
	}
	items := make([]coordinate, 0, limit)
	// GitHub filters by creation time only. An old run can be updated by a rerun,
	// so scan the unfiltered collection and select by modification time locally.
	err := walkCI(ctx, s, runsPath(repo), "workflow_runs", func(run coordinate) error {
		if run.UpdatedAt.IsZero() {
			return invalidCI("GitHub workflow run has no update time")
		}
		if compare(run, after) > 0 && (period.From == nil || !run.UpdatedAt.Before(*period.From)) &&
			(period.To == nil || run.UpdatedAt.Before(*period.To)) {
			at, _ := slices.BinarySearchFunc(items, run, compare)
			if at < limit {
				if len(items) == limit {
					items = items[:limit-1]
				}
				items = slices.Insert(items, at, run)
			}
		}
		return nil
	})
	return items, err
}

func (s source) manifestRuns(ctx context.Context, repo repository, in adaptersdk.ManifestInput, cursor *adaptersdk.Cursor) ([]coordinate, error) {
	return s.selectRuns(ctx, repo, in.Period, cursor, in.Limit+1)
}

func selectRunIDs(keys []adaptersdk.ObjectKey, cursor *adaptersdk.Cursor) ([]coordinate, error) {
	var after int64
	if cursor != nil {
		var ok bool
		after, ok = numeric(cursor.NativeId)
		if !ok {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "invalid GitHub workflow run selection cursor")
		}
	}
	items := make([]coordinate, 0, len(keys))
	for _, key := range keys {
		n, ok := numeric(key.NativeId)
		if !ok || key.NativeNs != "" || key.ObjectKind != adaptersdk.ObjectKeyObjectKindCiRun {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "GitHub object selection requires global workflow run IDs")
		}
		if n > after {
			items = append(items, coordinate{ID: n})
		}
	}
	slices.SortFunc(items, func(a, b coordinate) int { return cmp.Compare(a.ID, b.ID) })
	return slices.Compact(items), nil
}

func (s source) fetchCI(ctx context.Context, repo repository, in adaptersdk.FetchInput, m *envelope.Manifest, page *adaptersdk.Page) error {
	var items []coordinate
	var err error
	if len(in.ObjectKeys) > 0 {
		items, err = selectRunIDs(in.ObjectKeys, in.Cursor)
	} else {
		items, err = s.selectRuns(ctx, repo, in.Period, in.Cursor, 2)
	}
	if err != nil || len(items) == 0 {
		return err
	}
	item := items[0]
	path := runsPath(repo) + "/" + id(item.ID)
	var run workflowRun
	if err := s.get(ctx, "workflow_run", path, &run); err != nil {
		return err
	}
	if run.ID != item.ID || run.Repository.ID != repo.ID || run.WorkflowID <= 0 || run.Attempt <= 0 ||
		run.UpdatedAt.IsZero() || !validSHA(run.HeadSHA) || run.Event == "" || run.Status == "" {
		return invalidCI("GitHub workflow run details do not match the repository or lack metadata")
	}
	if !item.UpdatedAt.IsZero() && !run.UpdatedAt.Equal(item.UpdatedAt) {
		return adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "GitHub workflow run changed during selection")
	}

	history, err := s.workflowHistory(ctx, path, run)
	if err != nil {
		return err
	}
	if err := s.addWorkflowReports(ctx, repo, run, path, &history, m.CreatedAt, page); err != nil {
		return err
	}
	if err := history.write(run, repo.ID, m, page); err != nil {
		return err
	}
	if len(items) > 1 {
		m.Selection.End = false
		m.Selection.NextCursor = &envelope.Cursor{NativeId: id(run.ID), ModifiedAt: run.UpdatedAt}
	}
	return nil
}

func invalidCI(detail string) error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidResponse, detail)
}

// Rerun history can be partial. Retain records already read when a collection
// stops short, but never advance a run listing or manifest using that prefix.
func walkCI[T interface{ nativeID() int64 }](ctx context.Context, s source, path, collection string, visit func(T) error) error {
	query := url.Values{"per_page": {"100"}}
	seen := make(map[int64]struct{})
	var total int
	for current := 1; ; {
		rows, count, next, err := readCIPage[T](ctx, s, path, collection, query, current)
		if err != nil {
			return err
		}
		if current == 1 {
			total = count
		}
		if total != count || len(seen)+len(rows) > total {
			return invalidCI("GitHub Actions collection count changed")
		}
		for _, row := range rows {
			n := row.nativeID()
			if _, duplicate := seen[n]; duplicate || n <= 0 {
				return invalidCI("GitHub Actions collection repeated or omitted an ID")
			}
			if err := visit(row); err != nil {
				return err
			}
			seen[n] = struct{}{}
		}
		if next == 0 && len(seen) == total {
			return nil
		}
		if next == 0 || len(rows) == 0 || len(seen) == total {
			return invalidCI("GitHub Actions collection was cut short")
		}
		query.Set("page", strconv.Itoa(next))
		current = next
	}
}

func readCIPage[T any](ctx context.Context, s source, path, collection string, query url.Values, current int) (rows []T, total, next int, err error) {
	resp, err := s.request(ctx, collection, path+"?"+query.Encode()) //nolint:bodyclose // DecodeJSON owns the body
	if err != nil {
		return nil, 0, 0, err
	}
	links := resp.Header.Values("Link")
	var body map[string]json.RawMessage
	if err := adaptersdk.DecodeJSON(resp, &body); err != nil {
		return nil, 0, 0, err
	}
	var count *int
	if json.Unmarshal(body["total_count"], &count) != nil || count == nil || *count < 0 ||
		json.Unmarshal(body[collection], &rows) != nil || rows == nil {
		return nil, 0, 0, invalidCI("GitHub Actions collection has no list or count")
	}
	next, err = nextPage(links, current)
	return rows, *count, next, err
}
