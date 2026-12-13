package ci

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestReportRevisionPreservesFileIdentity(t *testing.T) {
	t.Parallel()
	start := time.Unix(100, 0)
	run := envelope.ScanToolRun{StartedAt: start, FinishedAt: start.Add(time.Second)}
	report := envelope.ScanReport{File: envelope.FileRef{Sha256: "same-file"}}
	first, err := reportRecord(&run, &report, start)
	require.NoError(t, err)
	retry, err := reportRecord(&run, &report, start.Add(time.Hour))
	require.NoError(t, err)
	require.Equal(t, first.SourceRevision, retry.SourceRevision)
	run.StartedAt, run.FinishedAt = start.Add(time.Minute), start.Add(2*time.Minute)
	second, err := reportRecord(&run, &report, start)
	require.NoError(t, err)
	// Cloud intake distinguishes executions after package deduplication.
	require.Equal(t, report.File.Sha256, *first.SourceRevision)
	require.Equal(t, first.SourceRevision, second.SourceRevision)
	require.NotEqual(t, first.Payload, second.Payload)
	run.Producer = "different"
	conflict, err := reportRecord(&run, &report, start)
	require.NoError(t, err)
	require.Equal(t, second.SourceRevision, conflict.SourceRevision)
	require.NotEqual(t, second.Payload, conflict.Payload)
}

func TestDocsSizeLimitAppliesToDocumentsOnly(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	p, err := LoadDocsProfile("profiles/git-markdown-openapi")
	require.NoError(t, err)
	for name, prefix := range map[string]string{"data.json": "[1,2]", "api.json": `{"openapi":"3.1.0"}`, "notes.md": "# Notes"} {
		path := filepath.Join(root, name)
		require.NoError(t, os.WriteFile(path, []byte(prefix), 0o600))
		require.NoError(t, os.Truncate(path, _maxDocBytes+1))
	}
	r, err := p.walkRoot(t.Context(), root, "")
	require.NoError(t, err)
	require.Len(t, r.skipped, 2)
	require.Equal(t, "api.json", r.skipped[0].Path)
	require.Equal(t, "notes.md", r.skipped[1].Path)
}
