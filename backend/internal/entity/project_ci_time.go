package entity

import "time"

type ProjectCITimeQuery struct {
	From, To time.Time
}

// ProjectCIJobTime groups finished executions with the same job key in one
// source area. Repeats are attempts whose source attempt number is above one.
type ProjectCIJobTime struct {
	AreaID, PipelineID       ID
	JobKey, SourceName       string
	ConfigFingerprint        string
	Attempts, Measured       int64
	TotalSeconds             int64
	Retries, MeasuredRetries int64
	RetrySeconds             int64
}

type ProjectCITime struct {
	Jobs                         []ProjectCIJobTime
	JobCount, Attempts, Measured int64
	IncompleteHistory            bool
	Notes                        []AccessNote
	Diagnostics                  ProjectCIDiagnostics
}

// ProjectCIRunFacts carries only the run and attempts visible under current source ACL.
type ProjectCIRunFacts struct {
	Run         CIRunVersion
	SourceName  string
	Provider    Provider
	HasChildren bool
	Attempts    []CIAttemptVersion
}

type ProjectCIDiagnostics struct {
	Timings                                       []SeriesPoint
	RetryFlips                                    []CIRetryFlip
	ComparableJobs, FlippedJobs, ScheduledUnknown int
	Scheduled                                     []CIScheduledCohort
}

type CIRetryFlip struct {
	RunID                                          ID
	Failed, Passed                                 ID
	SourceName, SHA, JobKey, Config, FailureReason string
	FailedAt, PassedAt                             time.Time
	Before, After                                  int
	RetrySeconds                                   *float64
}

type CIScheduledCohort struct {
	AreaID, ExampleRunID              ID
	SourceName, Workflow, Ref, Config string
	Runs, Timed                       int
	Outcomes                          map[string]int
	P50, P85, P95                     *float64
}
