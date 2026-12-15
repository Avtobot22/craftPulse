package adaptersdk

import (
	"context"
	"io"
	"net/url"
	"regexp"
	"strconv"
	"time"
)

// Snapshots are an optional capability of the built-in repository adapters.
// Only the adapter has access to the collection credential.
type SnapshotSource interface {
	Snapshot(context.Context, Call, SnapshotRequest) (RepositorySnapshot, error)
}

var revisionSHA = regexp.MustCompile("^[0-9a-f]{40}$")

func (s *server) RepositorySnapshot(ctx context.Context, req RepositorySnapshotRequestObject) (RepositorySnapshotResponseObject, error) {
	src, ok := s.src.(SnapshotSource)
	if !ok {
		return nil, errNotSupported
	}
	if req.Body == nil || (req.Body.Sha != nil && !revisionSHA.MatchString(*req.Body.Sha)) {
		return nil, invalid("invalid revision")
	}
	ctx, call := s.requestCall(ctx, req.ConnectionId, req.Params.XCraftpulseOrganization)
	out, err := src.Snapshot(ctx, call, *req.Body)
	if err != nil {
		return nil, err
	}
	out.Revisions = nonNil(out.Revisions)
	return RepositorySnapshot200JSONResponse(out), nil
}

const SnapshotLimit = 23 << 20 // encoded in a JSON reply bounded at 32 MiB

func ReadSnapshot(body io.Reader) (RepositorySnapshot, error) {
	data, err := io.ReadAll(io.LimitReader(body, SnapshotLimit+1))
	// Do not turn a timeout or interrupted download into a permanent
	// format error. The cloud queue can retry transient source failures.
	if err != nil {
		return RepositorySnapshot{}, classifyError(err)
	}
	if len(data) == 0 {
		return RepositorySnapshot{}, InvalidResponseError("empty repository archive")
	}
	if len(data) > SnapshotLimit {
		return RepositorySnapshot{}, classifyError(errResponseTooLarge)
	}
	return RepositorySnapshot{Archive: &data}, nil
}

type RevisionReader func(ctx context.Context, path string, dst any) error

// Both providers expose paged branch, commit and review listings. A new
// connection only needs its current default branch and open reviews.
func ListRevisions(ctx context.Context, read RevisionReader, base, branch string, since *time.Time, known *[]string, github bool) (RepositorySnapshot, error) {
	var out RepositorySnapshot
	branches, requests, commits := base+"/repository/branches", base+"/merge_requests?state=opened", base+"/repository/commits?all=true"
	if github {
		branches, requests, commits = base+"/branches", base+"/pulls?state=open", base+"/commits"
	}
	type item struct {
		Name   string         `json:"name"`
		SHA    string         `json:"sha"`
		ID     stringOrNumber `json:"id"`
		Number int64          `json:"number"`
		IID    int64          `json:"iid"`
		Commit struct {
			SHA string `json:"sha"`
			ID  string `json:"id"`
		} `json:"commit"`
		Head struct {
			SHA string `json:"sha"`
		} `json:"head"`
	}
	pages := func(endpoint string, visit func(item)) error {
		u, err := url.Parse(endpoint)
		if err != nil {
			return err
		}
		q := u.Query()
		q.Set("per_page", "100")
		for page := 1; page <= 50; page++ {
			q.Set("page", strconv.Itoa(page))
			u.RawQuery = q.Encode()
			var items []item
			if err := read(ctx, u.String(), &items); err != nil {
				return err
			}
			for _, v := range items {
				visit(v)
			}
			if len(items) < 100 {
				return nil
			}
		}
		return NewError(AdapterErrorCodeInvalidResponse, "revision inventory exceeded")
	}
	add := func(kind, ref, sha string) {
		if revisionSHA.MatchString(sha) {
			out.Revisions = append(out.Revisions, RepositoryRevision{Kind: RepositoryRevisionKind(kind), Ref: ref, Sha: sha})
		}
	}
	var changed []string
	seen := map[string]bool{}
	if known != nil {
		for _, sha := range *known {
			seen[sha] = true
		}
	}
	err := pages(branches, func(v item) {
		sha := v.Commit.ID
		if github {
			sha = v.Commit.SHA
		}
		if v.Name == branch {
			add("default", branch, sha)
		} else {
			add("push", v.Name, sha)
		}
		if !seen[sha] {
			changed = append(changed, sha)
			seen[sha] = true
		}
	})
	if err != nil {
		return out, err
	}
	err = pages(requests, func(v item) {
		if github {
			add("request", strconv.FormatInt(v.Number, 10), v.Head.SHA)
		} else {
			add("request", strconv.FormatInt(v.IID, 10), v.SHA)
		}
	})
	if err != nil || since == nil || len(changed) == 0 {
		return out, err
	}
	stamp := url.QueryEscape(since.UTC().Format(time.RFC3339))
	if !github {
		err = pages(commits+"&since="+stamp, func(v item) { add("push", "", string(v.ID)) })
		return out, err
	}
	for _, sha := range changed {
		if !revisionSHA.MatchString(sha) {
			continue
		}
		if err := pages(commits+"?sha="+sha+"&since="+stamp, func(v item) { add("push", "", v.SHA) }); err != nil {
			return out, err
		}
	}
	return out, nil
}

// GitLab uses string commit IDs while review IDs are numbers.
type stringOrNumber string

func (s *stringOrNumber) UnmarshalJSON(b []byte) error {
	if len(b) > 1 && b[0] == '"' {
		*s = stringOrNumber(b[1 : len(b)-1])
	}
	return nil
}
