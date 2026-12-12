package sandbox

import (
	"bytes"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestIsolatedProfile(t *testing.T) {
	image := os.Getenv("CLOUD_TEST_IMAGE")
	if image == "" {
		t.Skip("requires a locally built release profile")
	}
	name, digest, ok := strings.Cut(image, "@")
	require.True(t, ok)
	profile := entity.CheckProfile{ID: "python-default", Mode: "builtin", Image: name, Digest: digest, Script: []string{"craftpulse-ci code"}, Languages: []string{"python"}, AnalysisKinds: []string{"code"}}
	catalog := entity.CheckCatalog{Profiles: []entity.CheckProfile{profile}}
	tree := cloud.Tree{"app/main.py": []byte("def add(a,b):\n    return a + b\n")}
	c := entity.Component{ID: entity.ID(uuid.New()), PathPrefix: "app"}
	inventory, err := cloud.Discover(tree, []entity.Component{{Status: "confirmed", PathPrefix: "app"}})
	require.NoError(t, err)
	entries := inventory[0].Entries(c.ID, catalog)
	tasks, err := cloud.Plan(entity.CheckProfileVersion{ProjectID: entity.ID(uuid.New()), VersionNo: 1, Entries: entries}, []entity.Component{c}, nil, catalog)
	require.NoError(t, err)
	require.Len(t, tasks, 1)
	src := Source{Provider: "github", Native: "42", Instance: "https://github.com", SHA: strings.Repeat("a", 40)}
	runner := New("/var/run/docker.sock")
	require.NoError(t, runner.Ready(t.Context(), []string{image}))
	data, err := runner.Run(t.Context(), src, tree, tasks[0])
	require.NoError(t, err)
	result := envelope.Check(bytes.NewReader(data), envelope.DefaultLimits)
	require.Nil(t, result.Envelope)
	require.NotEmpty(t, result.ScanManifest.Tools)
	for _, tool := range result.ScanManifest.Tools {
		require.Nil(t, tool.Ci)
		require.Equal(t, src.SHA, *tool.Sha)
	}
}

func TestProfileCommand(t *testing.T) {
	task := cloud.Task{Profile: "go-default", Command: "craftpulse-ci code"}
	cmd, limit := profileCommand(task)
	require.Equal(t, "craftpulse-ci code --timeout=20m", cmd)
	require.Equal(t, 21*time.Minute, limit)
	task.Profile = "python-default"
	cmd, limit = profileCommand(task)
	require.Equal(t, task.Command, cmd)
	require.Equal(t, 7*time.Minute, limit)
}
