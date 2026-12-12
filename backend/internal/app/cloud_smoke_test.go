package app

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/sandbox"
	analyzer "github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestLocalCloudImages(t *testing.T) {
	path := os.Getenv("CLOUD_SMOKE_IMAGES")
	if path == "" {
		t.Skip("requires local Docker profile images")
	}
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	var images map[string]string
	require.NoError(t, json.Unmarshal(data, &images))
	e := newChecksEnv(t)
	ctx := t.Context()
	store := newCloudRepo(e.app)
	require.NoError(t, store.Tick(ctx, e.orgID))
	_, err = store.Execution(ctx, entity.Subject{OrganizationID: e.orgID, UserID: e.admin.UserID}, e.project, "run")
	require.NoError(t, err)
	src, err := store.Due(ctx, e.orgID)
	require.NoError(t, err)
	require.NoError(t, store.Schedule(ctx, src, time.Now(), []entity.CloudRevision{{SHA: strings.Repeat("a", 40), Kind: "default", Ref: "main"}}, ""))
	j, err := store.Claim(ctx, e.orgID)
	require.NoError(t, err)
	w := cloudWorker{pool: e.app, repo: store, orgs: e.orgs, runner: sandbox.New("/var/run/docker.sock")}
	for _, p := range []struct{ id, cmd, kinds, langs string }{
		{"go-default", "code", "code", "go"},
		{"python-default", "code", "code", "python"},
		{"js-default", "code", "code", "javascript typescript"},
		{"gitleaks-default", "secrets", "secrets", ""},
		{"opengrep-default", "sast", "sast", "go python javascript typescript"},
		{"trivy-default", "trivy", "sca iac", ""},
		{"git-markdown-openapi", "docs", "docs openapi", ""},
	} {
		name, digest, ok := strings.Cut(images[p.id], "@")
		require.True(t, ok)
		w.catalog.Profiles = append(w.catalog.Profiles, entity.CheckProfile{ID: p.id, Image: name, Digest: digest, Mode: "builtin", Script: []string{"craftpulse-ci " + p.cmd}, Languages: strings.Fields(p.langs), AnalysisKinds: strings.Fields(p.kinds)})
	}
	require.NoError(t, w.checkImages(ctx))
	tree := analyzer.Tree{
		"services/billing/go.mod":            []byte("module example.org/billing\n\ngo 1.24\n"),
		"services/billing/service.go":        []byte("package billing\nfunc Cost() int {return 1}\n"),
		"services/billing/docs/guide.md":     []byte("# Billing\n"),
		"services/billing/docs/openapi.yaml": []byte("openapi: 3.0.0\ninfo:\n  title: Billing\n  version: 1.0.0\npaths: {}\n"),
		"web/package.json":                   []byte("{}"),
		"web/app.ts":                         []byte("export function add(a:number,b:number){return a+b}\n"),
		"worker/requirements.txt":            []byte("requests==2.32.4\n"),
		"worker/main.py":                     []byte("def add(a,b):\n    return a + b\n"),
	}
	tasks, err := w.prepare(ctx, j, tree)
	require.NoError(t, err)
	require.NotEmpty(t, tasks)
	source := sandbox.Source{Provider: j.Provider, Native: j.Native, Instance: j.Instance, SHA: j.SHA}
	done := map[string]bool{}
	for _, task := range tasks {
		if done[task.Profile] {
			continue
		}
		done[task.Profile] = true
		t.Run(task.Profile, func(t *testing.T) {
			b, err := w.runner.Run(ctx, source, tree, task)
			require.NoError(t, err)
			incomplete, err := validatePackage(b, source, task)
			require.NoError(t, err)
			require.Empty(t, incomplete)
			v := envelope.Check(bytes.NewReader(b), envelope.DefaultLimits)
			for _, tool := range v.ScanManifest.Tools {
				t.Log(tool.Producer, tool.ExitClass, tool.Completeness, len(tool.Reports))
			}
			receipt, err := e.uc.SubmitCloud(ctx, entity.Subject{OrganizationID: j.Org, UserID: j.Actor, ProjectID: j.Project}, j.Connection, j.Scope, j.Ref, bytes.NewReader(b))
			require.NoError(t, err)
			require.NoError(t, e.uc.ProcessPackage(ctx, j.Org, receipt.ID))
			rc, _, err := e.uc.Accepted(ctx, j.Org, receipt.ID)
			require.NoError(t, err)
			require.Equal(t, "accepted", string(rc.Status), rc.ReasonCode)
			require.Equal(t, "main", rc.CloudRef)
			require.NoError(t, e.norm.RunBatch(ctx, entity.NormalizeBatchJob{OrganizationID: j.Org, ReceiptID: receipt.ID}, func(context.Context) error { return nil }))
			var n int
			require.NoError(t, e.owner.QueryRow(ctx, "SELECT count(*) FROM normalize.report WHERE receipt_id=$1 AND component_id=$2", uuid.UUID(receipt.ID), uuid.UUID(task.Component)).Scan(&n))
			require.Positive(t, n)
		})
	}
	require.Len(t, done, 7)
}
