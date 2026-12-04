package ci

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestDocumentationQualityUsesPinnedCommits(t *testing.T) {
	ctx, root := t.Context(), t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		out, err := docsGit(ctx, root, args...).CombinedOutput()
		require.NoError(t, err, "%s", out)
		return strings.TrimSpace(string(out))
	}
	write := func(name, body string) {
		t.Helper()
		file := filepath.Join(root, name)
		require.NoError(t, os.MkdirAll(filepath.Dir(file), 0o755))
		require.NoError(t, os.WriteFile(file, []byte(body), 0o600))
	}
	commit := func(date, message string) string {
		t.Helper()
		git("add", ".")
		cmd := docsGit(ctx, root, "commit", "-m", message)
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_DATE="+date, "GIT_COMMITTER_DATE="+date)
		out, err := cmd.CombinedOutput()
		require.NoError(t, err, "%s", out)
		return git("rev-parse", "HEAD")
	}
	git("init", "-q")
	git("config", "user.name", "Quality fixture")
	git("config", "user.email", "quality@example.test")
	write("docs/start.md", "# Start\n[Install](install.md#install)\n")
	write("docs/install.md", "# Install\nUse the configured worker.\n")
	write("docs/old.md", "# Archive\n")
	write("src/worker.go", "package worker\nconst Port = 10\n")
	base := commit("2026-04-04T10:00:00Z", "base")
	write("src/worker.go", "package worker\nconst Port = 20\n")
	write("docs/old.md", "# Archive\nOld content.\n")
	head := commit("2026-04-08T10:00:00Z", "head")
	write("src/worker.go", "This dirty file must not affect evidence\n")

	docs := map[string]envelope.DocsQualityDocument{"docs/start.md": {}, "docs/install.md": {}, "docs/old.md": {}}
	ages := lastDocChanges(ctx, root, head, "docs", docs)
	require.NotNil(t, ages["docs/start.md"])
	require.NotNil(t, ages["docs/old.md"])
	assert.Equal(t, "2026-04-04T10:00:00Z", ages["docs/start.md"].Format(time.RFC3339))
	assert.Equal(t, "2026-04-08T10:00:00Z", ages["docs/old.md"].Format(time.RFC3339))
	rules := []docsImpactRule{{SourcePath: "src/worker.go", DocumentPath: "docs/install.md", Owner: "Storage team", Check: "Verify the worker port", Anchor: "install"}}
	state, analyzedBase, rows := documentationImpact(ctx, root, base, head, docs, rules)
	require.Equal(t, "compared", state)
	require.Equal(t, base, analyzedBase)
	require.Len(t, rows, 1)
	assert.Equal(t, "needs_review", rows[0].State)
	assert.Equal(t, "Verify the worker port", rows[0].Check)
	assert.Equal(t, docsSHA256([]byte("package worker\nconst Port = 20\n")), rows[0].SourceDigest)
	assert.True(t, rows[0].SourceBefore && rows[0].SourceAfter)

	review, err := json.Marshal(map[string]string{"reviewer": "maintainer", "source_sha256": rows[0].SourceDigest, "document_sha256": rows[0].DocumentDigest})
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(review, &rules[0].Review))
	_, _, rows = documentationImpact(ctx, root, base, head, docs, rules)
	require.Len(t, rows, 1)
	assert.Equal(t, "reviewed", rows[0].State)
	rules[0].Anchor = "missing"
	_, _, rows = documentationImpact(ctx, root, base, head, docs, rules)
	require.Len(t, rows, 1)
	assert.Equal(t, "anchor_missing", rows[0].State)
	state, _, _ = documentationImpact(context.Background(), root, strings.Repeat("a", 40), head, docs, rules)
	assert.Equal(t, "base_unavailable", state)
}

func TestDocumentationOpenAPIDescriptionAndOperationEvidence(t *testing.T) {
	spec := []byte(`openapi: 3.1.0
paths:
  /p:
    parameters:
      - name: org
        in: query
        description: Organization slug
    get:
      description: TBD
      parameters:
        - name: org
          in: query
          description: ''
      responses:
        '200':
          $ref: '#/components/responses/Ok'
    post:
      description: Submits a payment.
components:
  responses:
    Ok:
      description: Existing payment
`)
	counts := descriptionCounts(spec)
	require.NotNil(t, counts)
	assert.Equal(t, envelope.DocsDescriptionCounts{Operations: 2, DescribedOperations: 1, Parameters: 2, DescribedParameters: 1}, *counts)
	get, known := operationDigest(spec, "GET /p")
	require.True(t, known)
	changed := []byte(strings.ReplaceAll(string(spec), "Existing payment", "New payment"))
	next, known := operationDigest(changed, "GET /p")
	require.True(t, known)
	assert.NotEqual(t, get, next)
	post, known := operationDigest(spec, "POST /p")
	require.True(t, known)
	next, known = operationDigest(changed, "POST /p")
	require.True(t, known)
	assert.Equal(t, post, next)
}
