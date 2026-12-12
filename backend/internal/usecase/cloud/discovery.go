// Package cloud prepares bounded, credential-free source trees for the existing checks.
package cloud

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"path"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type Tree map[string][]byte

// ReadTree drops the provider archive prefix and only passes regular files to
// Docker. No names, modes, links or extended attributes are extracted on the host.
func ReadTree(data []byte) (Tree, error) {
	gz, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer gz.Close()
	stream := &io.LimitedReader{R: gz, N: 256 << 20}
	tr := tar.NewReader(stream)
	files := Tree{}
	var root string
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		// GitHub archives start with global PAX metadata outside the tree.
		if h.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		top, name, ok := strings.Cut(h.Name, "/")
		if !ok || top == "" || top == "." || top == ".." || root != "" && top != root {
			return nil, errors.New("invalid archive prefix")
		}
		root = top
		if h.Typeflag == tar.TypeDir || h.Typeflag == tar.TypeSymlink {
			continue
		}
		if h.Typeflag != tar.TypeReg || len(files) >= 50000 || h.Size > 32<<20 || len(name) > 1024 || !utf8.ValidString(name) || name == "" || path.IsAbs(name) || path.Clean(name) != name || name == "." || name == ".." || strings.HasPrefix(name, "../") || strings.ContainsAny(name, "\\\r\n\x00") || slices.Contains(strings.Split(name, "/"), ".git") {
			return nil, errors.New("unsafe or excessive repository entry")
		}
		if _, exists := files[name]; exists {
			return nil, errors.New("duplicate file")
		}
		b, err := io.ReadAll(tr)
		if err != nil {
			return nil, err
		}
		files[name] = b
	}
	if _, err = io.Copy(io.Discard, stream); err != nil || stream.N == 0 || len(files) == 0 {
		return nil, errors.New("invalid or oversized repository archive")
	}
	return files, nil
}

type Component struct {
	Path         string
	Languages    []string
	Roots        map[string][]string
	Dependencies []string
}

var (
	specPattern = regexp.MustCompile(`(?m)^\s*(?:\{\s*)?["']?(?:openapi|swagger)["']?\s*:\s*["']?[23]\.`)
	manifests   = map[string]string{"go.mod": "go", "package.json": "javascript", "pyproject.toml": "python", "setup.py": "python", "requirements.txt": "python", "Pipfile": "python", "Cargo.toml": "rust", "pom.xml": "java", "build.gradle": "java", "build.gradle.kts": "kotlin", "composer.json": "php", "Gemfile": "ruby"}
	extensions  = map[string]string{".go": "go", ".py": "python", ".js": "javascript", ".jsx": "javascript", ".ts": "typescript", ".tsx": "typescript", ".mjs": "javascript", ".cjs": "javascript", ".rs": "rust", ".java": "java", ".rb": "ruby", ".php": "php", ".kt": "kotlin", ".cs": "csharp"}
)

func within(name, prefix string) bool {
	return prefix == "" || name == prefix || strings.HasPrefix(name, prefix+"/")
}

func parent(name string) string {
	p := path.Dir(name)
	if p == "." {
		return ""
	}
	return p
}

func add(values []string, v string) []string {
	if v != "" && !slices.Contains(values, v) {
		values = append(values, v)
	}
	return values
}

func ignore(name string) bool {
	for _, part := range strings.Split(name, "/") {
		switch part {
		case "node_modules", "vendor", "__pycache__", ".venv", "venv", "dist", "target", "build", "coverage", "testdata", "fixtures", ".git":
			return true
		}
	}
	return false
}

// A file belongs to its nearest component. A rejected path also forms a
// boundary so a parent task cannot silently scan its contents.
func owner(name string, paths map[string]bool) (string, bool) {
	for dir := parent(name); ; dir = parent(dir) {
		if _, ok := paths[dir]; ok {
			return dir, true
		}
		if dir == "" {
			return "", false
		}
	}
}

func documentKind(name string, data []byte) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".md", ".markdown":
		return "docs"
	case ".json", ".yaml", ".yml":
		if specPattern.Match(data[:min(len(data), 65536)]) {
			return "openapi"
		}
		if path.Ext(name) == ".json" && len(data) <= 4<<20 {
			var spec struct {
				OpenAPI string `json:"openapi"`
				Swagger string `json:"swagger"`
			}
			if json.Unmarshal(data, &spec) == nil && (strings.HasPrefix(spec.OpenAPI, "3.") || strings.HasPrefix(spec.Swagger, "2.")) {
				return "openapi"
			}
		}
	}
	return ""
}

// Manual paths override heuristics, including a manual whole-repository
// component. An automatically discovered root can still grow new services.
func Discover(tree Tree, current []entity.Component) ([]Component, error) {
	paths := map[string]bool{}
	fixed := map[string]bool{}
	for cIndex := range current {
		c := &current[cIndex]
		paths[c.PathPrefix] = paths[c.PathPrefix] || c.Status == entity.ComponentConfirmed
		if c.Origin != entity.ComponentManifest || c.Status != entity.ComponentConfirmed {
			fixed[c.PathPrefix] = true
		}
	}
	files := slices.Sorted(maps.Keys(tree))
	for _, name := range files {
		if ignore(name) {
			continue
		}
		if _, ok := owner(name, fixed); ok {
			continue
		}
		if manifests[path.Base(name)] != "" {
			paths[parent(name)] = true
			continue
		}
		if extensions[strings.ToLower(path.Ext(name))] != "" {
			parts := strings.SplitN(name, "/", 3)
			if len(parts) == 3 && (parts[0] == "services" || parts[0] == "apps") {
				prefix := parts[0] + "/" + parts[1]
				if d, ok := owner(name, paths); !ok || !within(d, prefix) {
					paths[prefix] = true
				}
			}
		}
	}
	parts := map[string]*Component{}
	for _, name := range files {
		if ignore(name) {
			continue
		}
		dir, ok := owner(name, paths)
		if ok && !paths[dir] {
			continue
		}
		base, ext := path.Base(name), strings.ToLower(path.Ext(name))
		kind := documentKind(name, tree[name])
		// In a monorepo an unowned top-level README must not bind every
		// nested document to a newly discovered catch-all service.
		if !ok && len(paths) > 0 && kind != "" && parent(name) == "" {
			continue
		}
		if !ok && len(paths) > 0 && kind == "" && extensions[ext] == "" && base != "Dockerfile" && ext != ".tf" {
			continue
		}
		c := parts[dir]
		if c == nil {
			c = &Component{Path: dir, Roots: map[string][]string{}}
			parts[dir] = c
			if len(parts) > 256 {
				return nil, errors.New("too many components")
			}
		}
		if lang := manifests[base]; lang != "" {
			c.Languages = add(c.Languages, lang)
			c.Dependencies = append(c.Dependencies, name)
		}
		c.Languages = add(c.Languages, extensions[ext])
		if kind != "" {
			root := parent(name)
			for d := root; d != dir && d != ""; d = parent(d) {
				switch strings.ToLower(path.Base(d)) {
				case "docs", "doc", "documentation", "openapi", "swagger", "api":
					root = d
				}
			}
			c.Roots[root] = add(c.Roots[root], kind)
		}
	}
	var out []Component
	for _, p := range slices.Sorted(maps.Keys(parts)) {
		c := parts[p]
		slices.Sort(c.Languages)
		// Prefer named documentation directories to an incidental README at
		// the service root, without dropping a specification at that root.
		if len(c.Roots) > 1 && slices.Equal(c.Roots[p], []string{"docs"}) && slices.ContainsFunc(slices.Collect(maps.Keys(c.Roots)), func(root string) bool { return root != p && slices.Contains(c.Roots[root], "docs") }) {
			delete(c.Roots, p)
		}
		for _, root := range slices.Sorted(maps.Keys(c.Roots)) {
			for dir := root; dir != p; {
				dir = parent(dir)
				if _, ok := c.Roots[dir]; ok {
					for _, k := range c.Roots[root] {
						c.Roots[dir] = add(c.Roots[dir], k)
					}
					delete(c.Roots, root)
				}
			}
		}
		out = append(out, *c)
	}
	return out, nil
}

func (c Component) Entries(id entity.ID, catalog entity.CheckCatalog) []entity.ProfileEntry {
	var entries []entity.ProfileEntry
	for profileIndex := range catalog.Profiles {
		profile := &catalog.Profiles[profileIndex]
		if profile.Mode != entity.CheckModeBuiltin {
			continue
		}
		for _, kind := range profile.AnalysisKinds {
			langs := c.Languages
			if len(profile.Languages) == 0 && !profile.AnyLanguage {
				langs = []string{""}
			}
			if kind == "docs" || kind == "openapi" {
				found := false
				for _, kinds := range c.Roots {
					found = found || slices.Contains(kinds, kind)
				}
				if !found {
					continue
				}
			}
			for _, lang := range langs {
				if lang != "" && !profile.AnyLanguage && !slices.Contains(profile.Languages, lang) {
					continue
				}
				entries = append(entries, entity.ProfileEntry{ComponentID: id, AnalysisKind: kind, Language: lang, Mode: profile.Mode, ProfileID: profile.ID})
				// One profile emits one report of each kind per component,
				// even when it processes several languages (e.g. JS and TS).
				break
			}
		}
	}
	return entries
}

// DocumentPaths is independent of check profiles, including files outside named
// documentation directories. Only paths and formats leave the archive reader.
func DocumentPaths(tree Tree) map[string]string {
	out := make(map[string]string)
	for name, data := range tree {
		if ignore(name) || len(name) > 1024 {
			continue
		}
		switch documentKind(name, data) {
		case "docs":
			out[name] = "markdown"
		case "openapi":
			out[name] = "openapi"
		}
	}
	return out
}
