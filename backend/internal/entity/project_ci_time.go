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
}
