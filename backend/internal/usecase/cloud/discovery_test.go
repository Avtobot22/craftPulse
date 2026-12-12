package cloud

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestDiscoverMonorepo(t *testing.T) {
	current := []entity.Component{
		{PathPrefix: "services/api", Status: entity.ComponentConfirmed, Origin: entity.ComponentManual},
		{PathPrefix: "legacy", Status: entity.ComponentRejected},
	}
	tree := Tree{
		"README.md": {}, "docs/guide.md": {}, "api/spec.json": []byte(`{"info":{},"openapi":"3.1.0"}`),
		"services/api/go.mod": {}, "services/api/plugin/package.json": {}, "services/api/docs/deep/page.md": {},
		"services/api/docs/spec.yml": []byte("openapi: 3.0.1\n"),
		"services/web/main.ts":       {}, "legacy/setup.py": {}, "worker/pyproject.toml": {}, "worker/vendor/vue/package.json": {},
	}
	parts, err := Discover(tree, current)
	require.NoError(t, err)
	require.Len(t, parts, 4)
	require.Equal(t, map[string][]string{"docs": {"docs"}, "api": {"openapi"}}, parts[0].Roots)
	require.Equal(t, "services/api", parts[1].Path)
	require.Equal(t, []string{"go", "javascript"}, parts[1].Languages)
	require.Len(t, parts[1].Dependencies, 2)
	require.ElementsMatch(t, []string{"docs", "openapi"}, parts[1].Roots["services/api/docs"])
	require.Equal(t, "services/web", parts[2].Path)
	require.Equal(t, []string{"typescript"}, parts[2].Languages)
	require.Equal(t, []string{"python"}, parts[3].Languages)
	task := Task{Boundaries: map[string]bool{"": true, "legacy": false, "services/api": true}}
	require.True(t, task.Includes("docs/guide.md"))
	require.False(t, task.Includes("services/api/go.mod"))
	require.False(t, task.Includes("legacy/setup.py"))
}

func TestProjectFilesWithoutService(t *testing.T) {
	tree := Tree{"README.md": {}, "api.yaml": []byte("openapi: 3.0.1\n"), "services/orders/go.mod": {}, "services/orders/docs/guide.md": {}, "vendor/other/README.md": {}}
	parts, err := Discover(tree, nil)
	require.NoError(t, err)
	require.Len(t, parts, 1)
	require.Equal(t, "services/orders", parts[0].Path)
	require.Equal(t, map[string]string{"README.md": "markdown", "api.yaml": "openapi", "services/orders/docs/guide.md": "markdown"}, DocumentPaths(tree))
}

func TestReadTree(t *testing.T) {
	archive := func(entries ...string) []byte {
		var b bytes.Buffer
		gz := gzip.NewWriter(&b)
		w := tar.NewWriter(gz)
		require.NoError(t, w.WriteHeader(&tar.Header{
			Name: "pax_global_header", Typeflag: tar.TypeXGlobalHeader,
			PAXRecords: map[string]string{"comment": "c1e093fbf79cbf2720a41e4075f4a6832b76ee41"},
		}))
		for _, name := range entries {
			require.NoError(t, w.WriteHeader(&tar.Header{Name: name, Size: 2}))
			_, err := w.Write([]byte("ok"))
			require.NoError(t, err)
		}
		require.NoError(t, w.Close())
		require.NoError(t, gz.Close())
		return b.Bytes()
	}
	got, err := ReadTree(archive("repo-sha/docs/main.md"))
	require.NoError(t, err)
	require.Equal(t, Tree{"docs/main.md": []byte("ok")}, got)
	for _, bad := range []string{"repo/../path", "repo/.git/config", "repo//absolute", "other/file", "repo/duplicate"} {
		_, err = ReadTree(archive("repo/duplicate", bad))
		require.Error(t, err, bad)
	}
}

func TestEntriesMatchProfileOutputForMixedLanguages(t *testing.T) {
	c := Component{Languages: []string{"go", "javascript", "typescript"}}
	catalog := entity.CheckCatalog{Profiles: []entity.CheckProfile{
		{ID: "go-default", Mode: entity.CheckModeBuiltin, Languages: []string{"go"}, AnalysisKinds: []string{"code"}},
		{ID: "js-default", Mode: entity.CheckModeBuiltin, Languages: []string{"javascript", "typescript"}, AnalysisKinds: []string{"code"}},
		{ID: "opengrep-default", Mode: entity.CheckModeBuiltin, AnyLanguage: true, AnalysisKinds: []string{"sast"}},
	}}
	entries := c.Entries(entity.ID{1}, catalog)
	require.Len(t, entries, 3)
	require.Equal(t, "javascript", entries[1].Language)
	require.Equal(t, "sast", entries[2].AnalysisKind)
}

func TestIncrementalServiceInputs(t *testing.T) {
	a, b := entity.ID{1}, entity.ID{2}
	paths := map[string]bool{"api": true, "web": true}
	tasks := []Task{{Component: a, Prefix: "api", Image: "go@1", Boundaries: paths}, {Component: b, Prefix: "web", Image: "js@1", Boundaries: paths}}
	tree := Tree{"api/code.go": []byte("a"), "web/main.js": []byte("b"), "go.work": []byte("shared")}
	before := Fingerprints(tree, tasks)
	tree["api/code.go"] = []byte("updated")
	after := Fingerprints(tree, tasks)
	require.NotEqual(t, before[a.String()], after[a.String()])
	require.Equal(t, before[b.String()], after[b.String()])
	delete(tree, "api/code.go")
	require.NotEqual(t, after[a.String()], Fingerprints(tree, tasks)[a.String()])
	tree["go.work"] = []byte("changed")
	shared := Fingerprints(tree, tasks)
	require.NotEqual(t, after[b.String()], shared[b.String()])
	tasks[1].Image = "js@2"
	require.NotEqual(t, shared[b.String()], Fingerprints(tree, tasks)[b.String()])
}
