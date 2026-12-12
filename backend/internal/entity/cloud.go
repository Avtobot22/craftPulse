package entity

import "time"

type (
	CloudRevision struct{ SHA, Ref, Kind string }
	Snapshot      struct {
		Revisions []CloudRevision
		Archive   []byte
	}
)

type CheckExecution struct {
	Mode               string
	Available, Pending bool
	Repositories       int
	Discovered         []string
	Runs               []CloudCheckRun
}
type CloudCheckRun struct {
	Scanned, Reused                         int
	Repository, SHA, Reason, Status, Detail string
	CreatedAt                               time.Time
	Profiles                                []string
}
