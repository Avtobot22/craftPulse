package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestMRRequiredCheck_LatestRequiredAttempt(t *testing.T) {
	t.Parallel()
	id := entity.ID{1}
	ended := time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC)
	attempt := entity.CIAttemptVersion{
		AttemptID: entity.ID{1}, RunID: id, JobKey: "tests", ConfigFingerprint: []byte{1},
		AttemptNo: 1, Outcome: entity.CIFailed, FinishedAt: &ended,
	}
	retry := attempt
	retry.AttemptID, retry.AttemptNo, retry.Outcome = entity.ID{2}, 2, entity.CISuccess
	optional := attempt
	optional.AttemptID, optional.AllowFailure, optional.ConfigFingerprint = entity.ID{3}, true, []byte{2}
	required := attempt
	required.AttemptID, required.ConfigFingerprint = entity.ID{4}, []byte{3}
	run := entity.CIRun{
		Run: entity.CIRunVersion{RunID: id},
		CIAttempts: entity.CIAttempts{
			History: entity.AttemptHistoryComplete, Attempts: []entity.CIAttemptVersion{attempt, retry, optional, required},
		},
	}
	check := failedRequiredCheck(&run)
	require.NotNil(t, check)
	require.Equal(t, required.AttemptID, check.AttemptID)
	require.Equal(t, required.ConfigFingerprint, check.ConfigFingerprint)
	run.History = entity.AttemptHistoryTruncated
	require.Nil(t, failedRequiredCheck(&run))
}
