package github

import (
	"cmp"
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type workflowRun struct {
	coordinate
	WorkflowID     int64      `json:"workflow_id"`
	Name           string     `json:"name"`
	HeadBranch     string     `json:"head_branch"`
	HeadSHA        string     `json:"head_sha"`
	Event          string     `json:"event"`
	Status         string     `json:"status"`
	Conclusion     *string    `json:"conclusion"`
	Attempt        int        `json:"run_attempt"`
	StartedAt      *time.Time `json:"run_started_at"`
	CreatedAt      *time.Time `json:"created_at"`
	Repository     repository `json:"repository"`
	HeadRepository struct {
		ID int64 `json:"id"`
	} `json:"head_repository"`
	associatedPull int64
	Pulls          []struct {
		ID   int64  `json:"id"`
		Base branch `json:"base"`
	} `json:"pull_requests"`
}

func (c coordinate) nativeID() int64 { return c.ID }

func (r workflowRun) pullID(repoID int64) *string {
	// A run can list several PRs for a commit. Only a unique same-repository link is evidence.
	found := r.associatedPull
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

// GitHub can return an empty pull_requests array for a completed run. The
// commit endpoint still names its PRs. A branch name alone is not evidence:
// require the exact head repository and ref and one unambiguous base PR.
// The PR may have advanced since the run. Normalization verifies the run SHA
// against the current and historical heads before confirming the link.
func (s source) commitPull(ctx context.Context, repo repository, run *workflowRun) (int64, error) {
	if run.Event != "pull_request" || len(run.Pulls) != 0 || run.HeadBranch == "" || run.HeadRepository.ID <= 0 {
		return 0, nil
	}
	var found int64
	var ambiguous bool
	path := repo.path() + "/commits/" + run.HeadSHA + "/pulls"
	visit := func(p pull) {
		if p.Base.Repo.ID != repo.ID || p.Head.Repo.ID != run.HeadRepository.ID || p.Head.Ref != run.HeadBranch {
			return
		}
		// Branches can be reused after a PR closes. Reject a known time mismatch.
		if run.CreatedAt != nil && (p.OpenedAt.After(*run.CreatedAt) ||
			(p.ClosedAt != nil && p.ClosedAt.Before(*run.CreatedAt))) {
			return
		}
		if p.ID <= 0 || (found != 0 && found != p.ID) {
			ambiguous = true
		}
		found = p.ID
	}
	err := walk(ctx, s, "workflow_commit_pulls", path, url.Values{"per_page": {"100"}}, false, func(p pull) error { visit(p); return nil })
	// GitHub may no longer list a PR for a previous head. Only search the
	// same repository. MatchRunMRs still requires this exact SHA in local history.
	if err == nil && found == 0 && !ambiguous && run.HeadRepository.ID == repo.ID && run.CreatedAt != nil && !run.CreatedAt.IsZero() {
		owner, _, _ := strings.Cut(repo.FullName, "/")
		query := url.Values{"head": {owner + ":" + run.HeadBranch}, "state": {"all"}, "per_page": {"100"}}
		// Bound the extra lookup to one request. A partial list cannot prove uniqueness.
		links, lookupErr := arrayPage(ctx, s, "workflow_branch_pulls", repo.path()+"/pulls", query, false, func(p pull) error {
			if p.OpenedAt.IsZero() || (p.State == "closed" && p.ClosedAt == nil) || (p.MergedAt != nil && p.MergedAt.Before(*run.CreatedAt)) {
				return nil
			}
			visit(p)
			return nil
		})
		err = lookupErr
		if err == nil {
			next, pageErr := nextQuery(links)
			ambiguous = ambiguous || pageErr != nil || next != nil
		}
	}
	if err != nil {
		// Actions access does not imply access to pull requests. Do not lose
		// jobs or use a partial list when the association cannot be read.
		if retryCI(ctx, err) || hasCode(err, adaptersdk.AdapterErrorCodeUnavailable) {
			return 0, err
		}
		return 0, nil
	}
	if ambiguous {
		return 0, nil
	}
	return found, nil
}

func runsPath(repo repository) string { return repo.path() + "/actions/runs" }

func (s source) manifestRuns(ctx context.Context, repo repository, in adaptersdk.ManifestInput, cursor *adaptersdk.Cursor) ([]coordinate, error) {
	return s.selectRuns(ctx, repo, in.Period, cursor, in.Limit+1, true)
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

// Bound the work per fetch even when the caller requests a full 100-object page.
const _runsPerPage = 4

func (s source) fetchCI(ctx context.Context, repo repository, in adaptersdk.FetchInput, m *envelope.Manifest, page *adaptersdk.Page) error {
	limit := min(in.Limit, _runsPerPage)
	var items []coordinate
	var err error
	if len(in.ObjectKeys) > 0 {
		items, err = selectRunIDs(in.ObjectKeys, in.Cursor)
	} else {
		items, err = s.selectRuns(ctx, repo, in.Period, in.Cursor, limit+1, false)
	}
	if err != nil || len(items) == 0 {
		return err
	}
	// Only the first run may consume the entire request deadline. A slower
	// continuation starts the next page with its own full budget.
	extra, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var last workflowRun
	for i, item := range items {
		if i == limit || i > 0 && (extra.Err() != nil || page.Len() >= 500) {
			break
		}
		readCtx := ctx
		if i > 0 {
			readCtx = extra
		}
		data, err := s.readRun(readCtx, repo, item, len(in.ObjectKeys) != 0)
		if i > 0 && extra.Err() != nil && ctx.Err() == nil && !hasCode(err, adaptersdk.AdapterErrorCodeRateLimited) {
			break
		}
		if err != nil {
			return err
		}
		// Reports have a per-run file and byte budget. Give such a run its
		// own package, never splitting its jobs from the reports.
		if i > 0 && len(data.artifacts) > 0 {
			break
		}
		if err := s.addWorkflowReports(ctx, repo, data.run, data.artifacts, &data.history, m.CreatedAt, page); err != nil {
			return err
		}
		if err := data.history.write(data.run, repo.ID, m, page); err != nil {
			return err
		}
		last = data.run
		if i+1 == len(items) {
			return nil
		}
		if len(data.artifacts) > 0 {
			break
		}
	}
	m.Selection.End = false
	m.Selection.NextCursor = &envelope.Cursor{NativeId: id(last.ID), ModifiedAt: last.UpdatedAt}
	return nil
}

type runData struct {
	run       workflowRun
	history   workflowHistory
	artifacts []workflowArtifact
}

func (s source) readRun(ctx context.Context, repo repository, item coordinate, targeted bool) (runData, error) {
	var out runData
	path := runsPath(repo) + "/" + id(item.ID)
	if err := s.get(ctx, "workflow_run", path, &out.run); err != nil {
		if !targeted && hasCode(err, adaptersdk.AdapterErrorCodeNotFound) {
			s.runs.forget(s.listingKey(repo, false))
			return out, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "GitHub workflow run disappeared during selection")
		}
		return out, err
	}
	run := out.run
	if run.ID != item.ID || run.Repository.ID != repo.ID || run.WorkflowID <= 0 || run.Attempt <= 0 ||
		run.UpdatedAt.IsZero() || !validSHA(run.HeadSHA) || run.Event == "" || run.Status == "" {
		return out, invalidCI("GitHub workflow run details do not match the repository or lack metadata")
	}
	if !item.UpdatedAt.IsZero() && !run.UpdatedAt.Equal(item.UpdatedAt) {
		s.runs.forget(s.listingKey(repo, false))
		return out, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "GitHub workflow run changed during selection")
	}

	// Fetch independent evidence concurrently, then write in deterministic run order.
	var g sync.WaitGroup
	var historyErr, pullErr error
	g.Go(func() {
		out.run.associatedPull, pullErr = s.commitPull(ctx, repo, &run)
	})
	g.Go(func() {
		out.history, historyErr = s.workflowHistory(ctx, path, run)
	})
	var listErr error
	out.artifacts, listErr = s.workflowArtifacts(ctx, path)
	g.Wait()
	if pullErr != nil {
		return out, pullErr
	}
	if retryCI(ctx, listErr) {
		return out, listErr
	}
	if listErr != nil {
		for i := range out.history.attempts {
			out.history.attempts[i].markArtifact(envelope.CiAttemptV2ArtifactStatusUnavailable)
		}
	}
	return out, historyErr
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
