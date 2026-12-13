// TEMP github-repair: remove this file after synchronization.
package entity

import "time"

const (
	RepairListPR = iota + 1
	RepairPR
	RepairListCI
	RepairCI
)

type RepairCursor struct {
	List string
	Page *SourceCursor
	Seen bool
}

type GitHubRepair struct {
	BlockedUntil                  time.Time
	Org, Connection, Scope, Claim ID
	Phase                         int
	NativeID                      string
	Cursor                        RepairCursor
	Retry                         int
	Ready                         time.Time
	Reason                        string
	Waiting                       *ID
	Finished, Incomplete          bool
}
