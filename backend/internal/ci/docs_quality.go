package ci

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"os/exec"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const _docsQualityPolicy = ".craftpulse/docs-quality.json"

// A repository maintains one policy per documentation root in a tracked file. Reviews apply to the
// specified content, never to the modification timestamp or to a different file of the same name.
type docsQualityPolicy struct {
	Roots map[string]docsQualityRoot `json:"roots"`
}

type docsQualityRoot struct {
	Navigation []string                              `json:"navigation,omitempty"`
	Structure  bool                                  `json:"structure,omitempty"`
	Reviews    map[string]envelope.DocsContentReview `json:"reviews,omitempty"`
	Impact     []docsImpactRule                      `json:"impact,omitempty"`
}

type docsImpactRule struct {
	SourcePath   string `json:"source_path"`
	DocumentPath string `json:"document_path"`
	Operation    string `json:"operation,omitempty"`
	Owner        string `json:"owner"`
	Check        string `json:"check"`
	Anchor       string `json:"anchor,omitempty"`
	Review       *struct {
		Reviewer       string `json:"reviewer"`
		SourceDigest   string `json:"source_sha256"`
		DocumentDigest string `json:"document_sha256"`
	} `json:"review,omitempty"`
}

func docsGit(ctx context.Context, root string, args ...string) *exec.Cmd {
	command := append([]string{"--no-pager", "--literal-pathspecs", "-c", "safe.directory=*", "-C", root}, args...)
	return exec.CommandContext(ctx, "git", command...) //nolint:gosec // callers pass a checked SHA and literal paths
}

func qualityPath(p string) bool {
	return p != "" && len(p) <= 1024 && p == path.Clean(p) && p != "." && p != ".." &&
		!strings.HasPrefix(p, "../") && !strings.HasPrefix(p, "/") && !strings.ContainsAny(p, "\\\x00\r\n")
}

func docsCommit(sha string) bool { return _sha.MatchString(sha) && strings.Trim(sha, "0") != "" }

func docsBlob(ctx context.Context, root, sha, file string) ([]byte, bool) {
	if !docsCommit(sha) || !qualityPath(file) {
		return nil, false
	}
	cmd := docsGit(ctx, root, "cat-file", "blob", sha+":"+file)
	stdout, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return nil, false
	}
	data, err := io.ReadAll(io.LimitReader(stdout, _maxDocBytes+1))
	_ = stdout.Close()
	if cmd.Wait() != nil || err != nil || len(data) > _maxDocBytes {
		return nil, false
	}
	return data, true
}

func impactBlob(ctx context.Context, root, sha, file string) (data []byte, exists, known bool) {
	entry, err := docsGit(ctx, root, "ls-tree", "-z", sha, "--", file).Output()
	if err != nil {
		return nil, false, false
	}
	if len(entry) == 0 {
		return nil, false, true
	}
	meta, name, ok := bytes.Cut(entry, []byte{'\t'})
	if !ok || (string(bytes.TrimSuffix(name, []byte{0})) != file) ||
		!bytes.HasPrefix(meta, []byte("100")) || !bytes.Contains(meta, []byte(" blob ")) {
		return nil, true, false
	}
	data, known = docsBlob(ctx, root, sha, file)
	return data, true, known
}

func qualityDocument(md markdownDoc) envelope.DocsQualityDocument {
	var due *time.Time
	if day, err := time.Parse(time.DateOnly, md.metadata["next_review_due"]); err == nil {
		due = &day
	}
	return envelope.DocsQualityDocument{
		Type: md.metadata["type"], Audience: md.metadata["audience"], Language: md.metadata["lang"], NextReviewDue: due,
	}
}

func headingRules(levels []int) []string {
	var rules []string
	if len(levels) == 0 || levels[0] != 1 {
		rules = append(rules, "missing-initial-h1")
	}
	for i := 1; i < len(levels); i++ {
		if levels[i]-levels[i-1] > 1 {
			return append(rules, "heading-level-skipped")
		}
	}
	return rules
}

func (d *DocsRunner) collectQuality(ctx context.Context, scope DocsRoot, inventory *DocsInventory) {
	q := inventory.Quality
	if q == nil || !docsCommit(d.Job.SHA) {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	policy := docsQualityRoot{}
	if raw, ok := docsBlob(ctx, d.Root, d.Job.SHA, _docsQualityPolicy); ok {
		var all docsQualityPolicy
		if decodeStrict(raw, &all) != nil {
			q.ImpactState = "invalid_policy"
		} else {
			policy = all.Roots[scope.PathPrefix]
		}
	}
	q.ReviewConfigured = policy.Reviews != nil
	latest := lastDocChanges(ctx, d.Root, d.Job.SHA, scope.PathPrefix, q.Documents)
	for name, facts := range q.Documents {
		facts.LastChangedAt = latest[name]
		if review, ok := policy.Reviews[name]; ok {
			facts.Review = &review
		}
		q.Documents[name] = facts
	}
	if scope.Kind != "docs" {
		return
	}
	check := &docsCheck{root: d.Root, profile: d.Docs, parsed: map[string]markdownDoc{}, entries: map[string][]fs.DirEntry{}}
	q.Structure = policy.Structure
	if q.Structure {
		for name, facts := range q.Documents {
			if !slices.Contains(d.Docs.MarkdownExtensions, strings.ToLower(path.Ext(name))) {
				continue
			}
			md, _, err := check.markdown(name)
			if err != nil {
				q.Structure = false
				break
			}
			facts.StructuralRules = headingRules(md.headingLevels)
			q.Documents[name] = facts
		}
	}
	q.Navigation = navigation(check, q.Documents, policy.Navigation)
	if q.ImpactState == "" {
		q.ImpactState, q.BaseSHA, q.Impact = documentationImpact(ctx, d.Root, d.BaseSHA, d.Job.SHA, q.Documents, policy.Impact)
	}
}

func navigation(check *docsCheck, docs map[string]envelope.DocsQualityDocument, entries []string) bool {
	if len(entries) == 0 {
		return false
	}
	for _, name := range entries {
		if _, ok := docs[name]; !ok || !slices.Contains(check.profile.MarkdownExtensions, strings.ToLower(path.Ext(name))) {
			return false
		}
	}
	queue := slices.Clone(entries)
	for len(queue) > 0 {
		name := queue[0]
		queue = queue[1:]
		facts, ok := docs[name]
		if !ok || facts.Navigable {
			continue
		}
		facts.Navigable = true
		docs[name] = facts
		if !slices.Contains(check.profile.MarkdownExtensions, strings.ToLower(path.Ext(name))) {
			continue
		}
		md, _, err := check.markdown(name)
		if err != nil {
			return false
		}
		for _, link := range md.links {
			if link.image {
				continue
			}
			rule, target, external := check.link(name, link.target)
			if rule == _unreadableLink {
				return false
			}
			if !external && rule == "" && target != name {
				queue = append(queue, target)
			}
		}
	}
	return true
}

func lastDocChanges(ctx context.Context, root, sha, prefix string, docs map[string]envelope.DocsQualityDocument) map[string]*time.Time {
	out := make(map[string]*time.Time, len(docs))
	if len(docs) == 0 {
		return out
	}
	shallow, err := docsGit(ctx, root, "rev-parse", "--is-shallow-repository").Output()
	if err != nil {
		return out
	}
	args := []string{"log", "--first-parent", "--diff-merges=first-parent", "--root", "--format=format:%x1e%ct%x00", "--raw", "--no-abbrev", "--no-renames", "-z", sha, "--"}
	if prefix != "" {
		args = append(args, prefix)
	}
	cmd := docsGit(ctx, root, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return out
	}
	data, _ := io.ReadAll(io.LimitReader(stdout, 16<<20))
	_ = stdout.Close()
	_ = cmd.Wait()
	var when *time.Time
	parts := bytes.Split(data, []byte{0})
	for i := 0; i < len(parts); i++ {
		meta := bytes.TrimLeft(parts[i], "\n")
		if seconds, found := bytes.CutPrefix(meta, []byte{0x1e}); found {
			unix, err := strconv.ParseInt(string(seconds), 10, 64)
			when = nil
			if err == nil && unix > 0 {
				when = new(time.Unix(unix, 0).UTC())
			}
		}
		if !bytes.HasPrefix(meta, []byte{':'}) || i+1 >= len(parts)-1 {
			continue
		}
		i++
		name := string(parts[i])
		if _, known := docs[name]; !known {
			continue
		}
		if _, seen := out[name]; seen || when == nil {
			continue
		}
		fields := bytes.Fields(meta)
		if len(fields) != 5 || bytes.Equal(fields[2], fields[3]) {
			continue
		}
		out[name] = when
		if bytes.Equal(bytes.TrimSpace(shallow), []byte("true")) && bytes.Equal(fields[4], []byte("A")) {
			// Git invents a root at a shallow boundary. Its apparent additions are not evidence of age.
			out[name] = nil
		}
	}
	return out
}

func docsSHA256(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func documentationImpact(ctx context.Context, root, base, head string, docs map[string]envelope.DocsQualityDocument, rules []docsImpactRule) (state, comparedBase string, rows []envelope.DocsImpact) {
	if len(rules) == 0 {
		return "not_configured", "", nil
	}
	if !docsCommit(base) || base == head {
		return "base_unavailable", "", nil
	}
	if docsGit(ctx, root, "cat-file", "-e", base+"^{commit}").Run() != nil {
		return "base_unavailable", "", nil
	}
	rows = make([]envelope.DocsImpact, 0, len(rules))
	seen := map[[3]string]bool{}
	for _, rule := range rules {
		key := [3]string{rule.SourcePath, rule.DocumentPath, rule.Operation}
		_, known := docs[rule.DocumentPath]
		if !known || !qualityPath(rule.SourcePath) || rule.SourcePath == rule.DocumentPath || !qualityPath(rule.DocumentPath) ||
			strings.TrimSpace(rule.Owner) == "" || len(rule.Owner) > 256 || strings.TrimSpace(rule.Check) == "" || len(rule.Check) > 1024 ||
			len(rule.Operation) > 1024 || len(rule.Anchor) > 256 || seen[key] {
			return "invalid_policy", "", nil
		}
		seen[key] = true
		row := envelope.DocsImpact{
			SourcePath: rule.SourcePath, DocumentPath: rule.DocumentPath, Operation: rule.Operation,
			Owner: rule.Owner, Check: rule.Check, Anchor: rule.Anchor, State: "needs_review",
		}
		old, oldExists, oldKnown := impactBlob(ctx, root, base, rule.SourcePath)
		current, currentExists, currentKnown := impactBlob(ctx, root, head, rule.SourcePath)
		row.SourceBefore, row.SourceAfter = oldKnown && oldExists, currentKnown && currentExists
		if !oldKnown || !currentKnown || (!oldExists && !currentExists) {
			row.State = "unknown"
		} else if oldExists == currentExists && bytes.Equal(old, current) {
			continue
		} else {
			oldDigest, currentDigest := docsSHA256(old), docsSHA256(current)
			if rule.Operation != "" {
				oldKnown, currentKnown := true, true
				if oldExists {
					oldDigest, oldKnown = operationDigest(old, rule.Operation)
				}
				if currentExists {
					currentDigest, currentKnown = operationDigest(current, rule.Operation)
				}
				if !oldKnown || !currentKnown {
					row.State = "unknown"
				} else if oldDigest == currentDigest {
					continue
				}
			}
			row.SourceDigest = currentDigest
			if target, ok := docsBlob(ctx, root, head, rule.DocumentPath); ok {
				row.DocumentDigest = docsSHA256(target)
				if rule.Anchor != "" && !slices.Contains(parseMarkdown(target, "").anchors, rule.Anchor) {
					row.State = "anchor_missing"
				} else if row.State == "needs_review" && rule.Review != nil && strings.TrimSpace(rule.Review.Reviewer) != "" &&
					rule.Review.SourceDigest == row.SourceDigest && rule.Review.DocumentDigest == row.DocumentDigest {
					row.State = "reviewed"
				}
			} else {
				row.State = "unknown"
			}
		}
		rows = append(rows, row)
	}
	return "compared", base, rows
}

var _httpMethods = []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}

func openAPIRoot(data []byte) map[string]any {
	var doc map[string]any
	if yaml.Unmarshal(data, &doc) != nil {
		return nil
	}
	if doc["openapi"] == nil && doc["swagger"] == nil {
		return nil
	}
	return doc
}

func object(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func resolveOpenAPI(doc map[string]any, reference string) (any, bool) {
	pointer, ok := strings.CutPrefix(reference, "#/")
	if !ok {
		return nil, false
	}
	var value any = doc
	for _, key := range strings.Split(pointer, "/") {
		key = strings.ReplaceAll(strings.ReplaceAll(key, "~1", "/"), "~0", "~")
		value, ok = object(value)[key]
		if !ok {
			return nil, false
		}
	}
	return value, true
}

func operationDigest(data []byte, key string) (string, bool) {
	method, endpoint, ok := strings.Cut(key, " ")
	method = strings.ToLower(method)
	doc := openAPIRoot(data)
	if !ok || !slices.Contains(_httpMethods, method) || !strings.HasPrefix(endpoint, "/") || doc == nil {
		return "", false
	}
	pathItem := object(object(doc["paths"])[endpoint])
	if pathItem["$ref"] != nil {
		return "", false
	}
	op := object(pathItem[method])
	if op == nil {
		return docsSHA256(nil), true // operation is explicitly absent in a parsed specification
	}
	refs := map[string]any{}
	basis := []any{op, pathItem["parameters"], pathItem["servers"], doc["security"], doc["servers"]}
	var visit func(any) bool
	visit = func(value any) bool {
		switch obj := value.(type) {
		case map[string]any:
			if ref, ok := obj["$ref"].(string); ok {
				if _, seen := refs[ref]; !seen {
					var known bool
					refs[ref], known = resolveOpenAPI(doc, ref)
					if !known || len(refs) > 1000 || !visit(refs[ref]) {
						return false
					}
				}
			}
			for _, child := range obj {
				if !visit(child) {
					return false
				}
			}
		case []any:
			for _, child := range obj {
				if !visit(child) {
					return false
				}
			}
		}
		return true
	}
	if !visit(basis) {
		return "", false
	}
	canonical, err := json.Marshal([]any{basis, refs})
	return docsSHA256(canonical), err == nil
}

func descriptionCounts(data []byte) *envelope.DocsDescriptionCounts {
	doc := openAPIRoot(data)
	if doc == nil {
		return nil
	}
	var counts envelope.DocsDescriptionCounts
	for _, value := range object(doc["paths"]) {
		item := object(value)
		if item["$ref"] != nil {
			return nil
		}
		for _, method := range _httpMethods {
			op := object(item[method])
			if op == nil {
				continue
			}
			counts.Operations++
			if meaningfulDescription(op["description"]) {
				counts.DescribedOperations++
			}
			parameters := map[[2]string]bool{}
			for _, level := range []map[string]any{item, op} {
				values, _ := level["parameters"].([]any)
				for _, value := range values {
					param := object(value)
					if ref, ok := param["$ref"].(string); ok {
						resolved, known := resolveOpenAPI(doc, ref)
						if !known {
							return nil
						}
						param = object(resolved)
					}
					name, _ := param["name"].(string)
					in, _ := param["in"].(string)
					if name == "" || in == "" {
						return nil
					}
					parameters[[2]string{in, name}] = meaningfulDescription(param["description"])
				}
			}
			counts.Parameters += len(parameters)
			for _, described := range parameters {
				if described {
					counts.DescribedParameters++
				}
			}
		}
	}
	return &counts
}

func meaningfulDescription(value any) bool {
	text, _ := value.(string)
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "", "todo", "tbd", "n/a", "-", "description", "auto-generated description":
		return false
	}
	return true
}
