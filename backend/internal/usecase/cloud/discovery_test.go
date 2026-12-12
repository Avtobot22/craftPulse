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

func TestReadTree(t *testing.T) {
	archive := func(entries ...string) []byte {
		var b bytes.Buffer
		gz := gzip.NewWriter(&b)
		w := tar.NewWriter(gz)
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
	require.Equal(t, "ok", string(got["docs/main.md"]))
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
