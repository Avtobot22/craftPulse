package sandbox

import (
	"archive/tar"
	"bytes"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
)

const _lockedSum = "h1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

func sumLines(name string) string {
	return name + " " + _lockedSum + "\n" + name + "/go.mod " + _lockedSum + "\n"
}

type moduleTransport struct {
	mu   sync.Mutex
	urls []string
}

func (m *moduleTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.urls = append(m.urls, req.URL.String())
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("public artifact"))}, nil
}

func TestGoModuleProxy(t *testing.T) {
	tr := &moduleTransport{}
	proxy := &moduleProxy{client: &http.Client{Transport: tr}}
	task := cloud.Task{Profile: "go-default", Command: "craftpulse-ci code", Prefix: "svc"}
	tree := cloud.Tree{
		"svc/go.mod": []byte(`module example.org/service
go 1.24
require (
 github.com/Org/lib v1.2.3
 example.org/not-pinned v1.2.0
 example.org/local v1.0.0
 example.org/old v1.0.0
)
replace example.org/local => ./local
replace example.org/old => example.org/current v1.1.0
`),
		"svc/go.sum":   []byte(sumLines("github.com/Org/lib v1.2.3") + sumLines("example.org/current v1.1.0") + sumLines("example.org/local v1.0.0") + sumLines("example.org/old v1.0.0") + sumLines("example.org/unused v1.0.0")),
		"other/go.mod": []byte("module other\nrequire example.org/other v1.0.0\n"),
		"other/go.sum": []byte(sumLines("example.org/other v1.0.0")),
	}
	files := proxy.files(t.Context(), tree, task)
	require.Len(t, files, 6)
	require.Equal(t, files, proxy.files(t.Context(), tree, task))
	expected := make([]string, 0, 6)
	for _, base := range []string{"github.com/!org/lib/@v/v1.2.3", "example.org/current/@v/v1.1.0"} {
		for _, ext := range []string{".mod", ".info", ".zip"} {
			expected = append(expected, "https://proxy.golang.org/"+base+ext)
		}
	}
	require.ElementsMatch(t, expected, tr.urls)
	var b bytes.Buffer
	require.NoError(t, writeTree(&b, tree, task, files))
	rd := tar.NewReader(&b)
	var names []string
	for {
		h, err := rd.Next()
		if err == io.EOF {
			break
		}
		require.NoError(t, err)
		names = append(names, h.Name)
	}
	require.Contains(t, names, "proxy/github.com/!org/lib/@v/v1.2.3.zip")
	require.False(t, slices.ContainsFunc(names, func(s string) bool { return strings.HasPrefix(s, "src/proxy/") }))
	task.Profile = "python-default"
	require.Empty(t, proxy.files(t.Context(), tree, task))
	task.Profile = "go-default"
	tree["svc/vendor/modules.txt"] = []byte("vendored")
	require.Empty(t, proxy.files(t.Context(), tree, task))
	require.Len(t, tr.urls, 6)
}
