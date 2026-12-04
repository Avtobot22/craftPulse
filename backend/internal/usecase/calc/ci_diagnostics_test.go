package calc

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestProjectCIDiagnosticsKeepsTimingAndRetryCohortsSeparate(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 11, 27, 0, 0, 0, 0, time.UTC)
	at := func(seconds int) *time.Time { return new(base.Add(time.Duration(seconds) * time.Second)) }
	run := entity.CIRunVersion{
		RunID: entity.ID(uuid.New()), AreaID: entity.ID(uuid.New()), StartedAt: at(10), CreatedAt: at(0), FinishedAt: at(90),
		NativeStatus: "success", Outcome: entity.CISuccess, AttemptHistory: entity.AttemptHistoryComplete,
		AllowFailureSemantics: true, SHA: "123456", RefName: "main", WorkflowID: "14", WorkflowName: "Nightly", TriggerSource: "schedule",
	}
	attempt := func(key string, number int, status string, start, end int, queue *float64, allowed bool) entity.CIAttemptVersion {
		return entity.CIAttemptVersion{
			RunID: run.RunID, AttemptID: entity.ID(uuid.New()), JobKey: key, ConfigFingerprint: []byte(key),
			AttemptNo: number, NativeStatus: status, StartedAt: at(start), FinishedAt: at(end), DurationS: new(int64(end - start)),
			QueuedDurationSeconds: queue, AllowFailure: allowed, FailureKind: "",
		}
	}
	first := attempt("tests", 1, "failed", 10, 30, new(5.5), false)
	first.FailureKind = "script_failure"
	second := attempt("tests", 2, "success", 45, 70, new(0.0), false)
	f := entity.ProjectCIRunFacts{Run: run, Attempts: []entity.CIAttemptVersion{
		first, second, attempt("lint", 1, "success", 20, 42, nil, false), attempt("optional", 1, "failed", 10, 15, nil, true),
	}}
	window := entity.ProjectCITimeQuery{From: base, To: base.Add(time.Hour)}
	out := (&UseCase{}).CalculateProjectCIDiagnostics([]entity.ProjectCIRunFacts{f}, window)
	find := func(metric, estimator string) entity.Point {
		t.Helper()
		for _, v := range out.Timings {
			if v.MetricID == metric && v.Estimator == estimator {
				return v.Point
			}
		}
		t.Fatalf("no %s/%s", metric, estimator)
		return entity.Point{}
	}
	assert.Equal(t, new(80.0), find("I11", "wall:p95").Value)
	assert.Equal(t, new(90.0), find("I11", "end_to_end:p95").Value)
	queue := find("I12", "p50")
	assert.Equal(t, new(0.0), queue.Value)
	assert.Equal(t, 2, queue.MissingCount)
	assert.Equal(t, entity.StateProvisional, queue.State)
	assert.Equal(t, new(72.0), find("I13", "total").Value)
	assert.Equal(t, new(25.0), find("I13", "retries").Value)
	assert.Equal(t, new(30.0), find("I15", "p50").Value)
	assert.Equal(t, new(60.0), find("I16", "p50").Value)
	require.Len(t, out.RetryFlips, 1)
	assert.Equal(t, first.AttemptID, out.RetryFlips[0].Failed)
	assert.Equal(t, second.AttemptID, out.RetryFlips[0].Passed)
	assert.Equal(t, "script_failure", out.RetryFlips[0].FailureReason)
	assert.Equal(t, 3, out.ComparableJobs)
	require.Len(t, out.Scheduled, 1)
	assert.Equal(t, 1, out.Scheduled[0].Outcomes["success"])
	assert.Equal(t, new(80.0), out.Scheduled[0].P95)
	f.Run.AttemptHistory = entity.AttemptHistoryTruncated
	out = (&UseCase{}).CalculateProjectCIDiagnostics([]entity.ProjectCIRunFacts{f}, window)
	assert.Empty(t, out.RetryFlips)
	assert.Equal(t, 1, out.ScheduledUnknown)
	assert.Nil(t, find("I16", "p50").Value)
	assert.Equal(t, 72.0, find("I13", "total").Bound.Value)
}
