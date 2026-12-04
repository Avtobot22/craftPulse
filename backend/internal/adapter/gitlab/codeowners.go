package gitlab

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const _maxCodeowners = 256 << 10

func (h *historyReader) codeOwnerZones(ctx context.Context, project, ref string, files []envelope.MrDiffFile) *[]string {
	for _, name := range []string{"CODEOWNERS", "docs/CODEOWNERS", ".gitlab/CODEOWNERS"} {
		path := "/api/v4/" + project + "/repository/files/" + url.PathEscape(name) + "/raw"
		res, err := h.requestURL(ctx, "codeowners", path, url.Values{"ref": {ref}}, "text/plain", _maxCodeowners+1)
		if hasCode(err, adaptersdk.AdapterErrorCodeNotFound) {
			continue
		}
		if err != nil {
			return nil
		}
		if res.StatusCode == http.StatusNotFound {
			_ = res.Body.Close()
			continue
		}
		if res.StatusCode != http.StatusOK {
			_ = res.Body.Close()
			return nil
		}
		content, err := io.ReadAll(io.LimitReader(res.Body, _maxCodeowners+1))
		_ = res.Body.Close()
		if err != nil || len(content) > _maxCodeowners || !utf8.Valid(content) {
			return nil
		}
		return matchingCodeOwnerZones(string(content), files)
	}
	zones := []string{}
	return &zones
}

type ownershipRule struct {
	section string
	pattern string
	match   *regexp.Regexp
	exclude bool
}

var _sectionPattern = regexp.MustCompile(`^\^?\[([^\[\]]+)\](?:\[\d+\])?(?:\s+.*)?$`)

func matchingCodeOwnerZones(content string, files []envelope.MrDiffFile) *[]string {
	var rules []ownershipRule
	section := ""
	sectionLabels := map[string]string{}
	for raw := range strings.SplitSeq(content, "\n") {
		line := strings.TrimSpace(strings.TrimPrefix(raw, "\ufeff"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if m := _sectionPattern.FindStringSubmatch(line); m != nil {
			section = strings.TrimSpace(m[1])
			if !ownershipLabel(section) {
				return nil
			}
			key := strings.ToLower(section)
			if previous := sectionLabels[key]; previous != "" {
				section = previous
			} else {
				sectionLabels[key] = section
			}
			continue
		}
		fields := strings.FieldsFunc(line, unicode.IsSpace)
		if len(fields) == 0 || !ownershipLabel(fields[0]) || strings.ContainsAny(fields[0], `\[\]\\`) {
			return nil // No zone is inferred from a rule syntax this parser cannot replay.
		}
		pattern := strings.TrimPrefix(fields[0], "!")
		match, ok := ownershipGlob(pattern)
		if !ok || len(rules) >= 4096 {
			return nil
		}
		rules = append(rules, ownershipRule{section: section, pattern: pattern, match: match, exclude: pattern != fields[0]})
	}
	zones := map[string]bool{}
	for _, file := range files {
		paths := []string{file.NewPath}
		if file.RenamedFile {
			paths = append(paths, file.OldPath)
		}
		for _, path := range paths {
			matching := map[string]string{}
			excluded := map[string]bool{}
			for _, rule := range rules {
				if !rule.match.MatchString(path) {
					continue
				}
				if rule.exclude {
					excluded[rule.section] = true
					continue
				}
				zone := rule.section
				if zone == "" {
					zone = rule.pattern
				}
				matching[rule.section] = zone
			}
			for section, zone := range matching {
				if !excluded[section] {
					zones[zone] = true
				}
			}
		}
	}
	if len(zones) > 64 {
		return nil
	}
	out := make([]string, 0, len(zones))
	for zone := range zones {
		out = append(out, zone)
	}
	slices.Sort(out)
	return &out
}

func ownershipLabel(value string) bool {
	return value != "" && utf8.RuneCountInString(value) <= 160 && strings.IndexFunc(value, unicode.IsControl) < 0
}

func ownershipGlob(pattern string) (*regexp.Regexp, bool) {
	if pattern == "" || pattern == "/" {
		return nil, false
	}
	rooted := strings.HasPrefix(pattern, "/")
	pattern = strings.TrimPrefix(pattern, "/")
	var expr strings.Builder
	if !rooted {
		expr.WriteString(`(?:^|/)`)
	} else {
		expr.WriteByte('^')
	}
	for pattern != "" {
		switch {
		case strings.HasPrefix(pattern, "**/"):
			expr.WriteString(`(?:.*/)?`)
			pattern = pattern[3:]
		case pattern == "/":
			expr.WriteString(`/.*`)
			pattern = ""
		case pattern[0] == '*':
			expr.WriteString(`[^/]*`)
			pattern = pattern[1:]
		case pattern[0] == '?':
			expr.WriteString(`[^/]`)
			pattern = pattern[1:]
		default:
			_, n := utf8.DecodeRuneInString(pattern)
			expr.WriteString(regexp.QuoteMeta(pattern[:n]))
			pattern = pattern[n:]
		}
	}
	expr.WriteByte('$')
	match, err := regexp.Compile(expr.String())
	return match, err == nil
}
