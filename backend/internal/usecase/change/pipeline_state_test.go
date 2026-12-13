package change

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestPipelineStateNeedsPositiveEvidence(t *testing.T) {
	t.Parallel()
	r := entity.CIRunVersion{}
	require.Equal(t, "reports_missing", pipelineState("merged", r, "reports_missing"))
	require.Equal(t, "reports_missing", pipelineState("closed", r, "reports_missing"))
	require.Equal(t, "running", pipelineState("open", r, "reports_missing"))
	r.RunID[0] = 1
	r.Outcome = entity.CIUnknown
	require.Equal(t, "reports_missing", pipelineState("merged", r, "complete"))
	r.Outcome = entity.CIRunning
	require.Equal(t, "running", pipelineState("merged", r, "reports_missing"))
	r.Outcome = entity.CISuccess
	require.Equal(t, "complete", pipelineState("merged", r, "complete"))
	require.Equal(t, "reports_missing", pipelineState("merged", r, "reports_missing"))
}
