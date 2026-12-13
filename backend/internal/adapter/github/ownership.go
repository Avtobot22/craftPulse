package github

import (
	"context"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

// Read ownership at the base commit, never from an untrusted PR head.
// GraphQL has a separate budget from the REST history and workflow endpoints.
const _ownershipQuery = `query($owner:String!, $name:String!, $number:Int!, $cursor:String, $first:Boolean!, $config:String!, $root:String!, $docs:String!) {
  repository(owner:$owner, name:$name) {
    config: object(expression:$config) @include(if:$first) { ... on Blob { text isTruncated } }
    root: object(expression:$root) @include(if:$first) { ... on Blob { text isTruncated } }
    docs: object(expression:$docs) @include(if:$first) { ... on Blob { text isTruncated } }
    assignableUsers(first:100) @include(if:$first) { nodes { login databaseId } }
    pullRequest(number:$number) {
      headRefOid baseRefOid
      reviewThreads(first:100) @include(if:$first) { totalCount nodes { id isResolved } pageInfo { hasNextPage endCursor } }
      files(first:100, after:$cursor) { totalCount nodes { path } pageInfo { hasNextPage endCursor } }
    }
  }
}`

type ownerBlob struct {
	Text        *string
	IsTruncated bool
}

type ownerPage struct {
	Errors []struct{ Type string }
	Data   struct {
		Repository struct {
			Config, Root, Docs *ownerBlob
			AssignableUsers    struct {
				Nodes []struct {
					Login      string
					DatabaseID int64
				}
			}
			PullRequest struct {
				HeadRefOid, BaseRefOid string
				ReviewThreads          *threadPage
				Files                  struct {
					TotalCount int
					Nodes      []struct{ Path string }
					PageInfo   struct {
						HasNextPage bool
						EndCursor   string
					}
				}
			}
		}
	}
}

// GraphQL may report a limit in a successful HTTP response.
func (p *ownerPage) rateLimit(err error) error {
	if hasCode(err, adaptersdk.AdapterErrorCodeRateLimited) {
		return err
	}
	for _, e := range p.Errors {
		if e.Type == "RATE_LIMITED" {
			return adaptersdk.NewError(adaptersdk.AdapterErrorCodeRateLimited, "GitHub GraphQL rate limited")
		}
	}
	return nil
}

// Ownership is optional. A missing file, unavailable API, changing diff or
// incomplete page must not invalidate the main history or invent ownership.
func (s source) ownership(ctx context.Context, repo repository, p *pull) (diagnostics *envelope.MrReviewDiagnostics, limit error) {
	if !validSHA(p.Base.SHA) || p.ChangedFiles <= 0 || p.ChangedFiles > 3000 {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	owner, name, _ := strings.Cut(repo.FullName, "/")
	vars := map[string]any{
		"owner": owner, "name": name, "number": p.Number, "first": true,
		"config": p.Base.SHA + ":.github/CODEOWNERS", "root": p.Base.SHA + ":CODEOWNERS", "docs": p.Base.SHA + ":docs/CODEOWNERS",
	}
	// Keep thread totals even when there is no CODEOWNERS file.
	var firstThreads *threadPage
	defer func() {
		if limit != nil {
			return
		}
		total, unresolved, ok, err := s.threadCounts(ctx, owner, name, p, firstThreads)
		if !ok {
			limit = err
			return
		}
		if diagnostics == nil {
			diagnostics = &envelope.MrReviewDiagnostics{}
		}
		diagnostics.ResolvableDiscussions = &total
		diagnostics.UnresolvedDiscussions = &unresolved
	}()
	var content *string
	users := map[string]string{}
	paths := make([]string, 0, p.ChangedFiles)
	seen := map[string]bool{}
	for {
		var page ownerPage
		payload := map[string]any{"query": _ownershipQuery, "variables": vars}
		if err := s.sendJSON(ctx, "review_ownership", http.MethodPost, "/graphql", payload, &page); err != nil || len(page.Errors) > 0 {
			return nil, page.rateLimit(err)
		}
		r := &page.Data.Repository
		pr := &r.PullRequest
		if pr.BaseRefOid != p.Base.SHA || pr.HeadRefOid != p.Head.SHA {
			return nil, nil
		}
		if vars["first"] == true {
			firstThreads = pr.ReviewThreads
		}
		if pr.Files.TotalCount != p.ChangedFiles || len(pr.Files.Nodes) == 0 {
			return nil, nil
		}
		if content == nil {
			for _, blob := range []*ownerBlob{r.Config, r.Root, r.Docs} {
				if blob != nil {
					if blob.IsTruncated || blob.Text == nil || len(*blob.Text) > 256<<10 {
						return nil, nil
					}
					content = blob.Text
					break
				}
			}
			if content == nil {
				return nil, nil
			}
			for _, u := range r.AssignableUsers.Nodes {
				if u.DatabaseID > 0 && u.Login != "" {
					users["@"+strings.ToLower(u.Login)] = id(u.DatabaseID)
				}
			}
		}
		for _, f := range pr.Files.Nodes {
			if f.Path == "" || seen[f.Path] || len(paths) >= p.ChangedFiles {
				return nil, nil
			}
			paths = append(paths, f.Path)
			seen[f.Path] = true
		}
		info := pr.Files.PageInfo
		if !info.HasNextPage {
			break
		}
		if info.EndCursor == "" || len(paths) >= p.ChangedFiles {
			return nil, nil
		}
		vars["cursor"], vars["first"] = info.EndCursor, false
	}
	if len(paths) != p.ChangedFiles {
		return nil, nil
	}
	return matchOwners(*content, paths, users, p.UpdatedAt), nil
}

type ownerRule struct {
	pattern string
	match   *regexp.Regexp
	tokens  []string
}

// Evaluate the last matching line, including an explicit clearing rule.
// Only a fully resolved list of individual users establishes formal owners.
func matchOwners(content string, paths []string, users map[string]string, at time.Time) *envelope.MrReviewDiagnostics {
	var rules []ownerRule
	for raw := range strings.SplitSeq(strings.TrimPrefix(content, "\ufeff"), "\n") {
		fields := strings.Fields(raw)
		if len(fields) == 0 || strings.HasPrefix(fields[0], "#") {
			continue
		}
		pattern := fields[0]
		if len(rules) >= 4096 || utf8.RuneCountInString(pattern) > 160 || strings.IndexFunc(pattern, unicode.IsControl) >= 0 ||
			strings.HasPrefix(pattern, "!") || strings.ContainsAny(pattern, "[]\\") {
			return nil
		}
		match := ownerGlob(pattern)
		if match == nil {
			return nil
		}
		tokens := fields[1:]
		if i := slices.IndexFunc(tokens, func(s string) bool { return strings.HasPrefix(s, "#") }); i >= 0 {
			tokens = tokens[:i]
		}
		rules = append(rules, ownerRule{pattern, match, tokens})
	}
	zones := []string{}
	owners := map[string][]string{}
	for _, path := range paths {
		for i := len(rules) - 1; i >= 0; i-- {
			r := &rules[i]
			if !r.match.MatchString(path) {
				continue
			}
			if len(r.tokens) == 0 || slices.Contains(zones, r.pattern) {
				break
			}
			if len(zones) >= 64 {
				return nil
			}
			zones = append(zones, r.pattern)
			var ids []string
			for _, token := range r.tokens {
				native := users[strings.ToLower(token)]
				if native == "" {
					ids = nil
					break
				}
				if !slices.Contains(ids, native) {
					ids = append(ids, native)
				}
				if len(ids) > 64 {
					return nil
				}
			}
			if len(ids) > 0 {
				slices.Sort(ids)
				owners[r.pattern] = ids
			}
			break
		}
	}
	slices.Sort(zones)
	d := &envelope.MrReviewDiagnostics{OwnershipZones: &zones, OwnershipFrom: &at}
	if len(owners) > 0 {
		d.OwnershipOwners = &owners
	}
	return d
}

func ownerGlob(pattern string) *regexp.Regexp {
	dir := strings.HasSuffix(pattern, "/")
	pattern = strings.TrimSuffix(pattern, "/")
	if pattern == "" {
		return nil
	}
	prefix := "(?:^|/)"
	if strings.Contains(pattern, "/") {
		prefix = "^"
	}
	var b strings.Builder
	b.WriteString(prefix)
	parts := strings.Split(strings.TrimPrefix(pattern, "/"), "/")
	for i, part := range parts {
		if part == "" {
			return nil
		}
		if i > 0 && parts[i-1] != "**" {
			b.WriteByte('/')
		}
		if part == "**" {
			if i == len(parts)-1 {
				b.WriteString(".*")
			} else {
				b.WriteString("(?:.*/)?")
			}
			continue
		}
		s := regexp.QuoteMeta(part)
		s = strings.ReplaceAll(s, "\\*", "[^/]*")
		b.WriteString(strings.ReplaceAll(s, "\\?", "[^/]"))
	}
	if dir {
		b.WriteString("/.*")
	}
	b.WriteByte('$')
	re, err := regexp.Compile(b.String())
	if err != nil {
		return nil
	}
	return re
}
