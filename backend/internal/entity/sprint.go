package entity

import "time"

type SprintQuery struct {
	Project, ID, Team    *ID
	From, To             *time.Time
	AlignPlannedMidpoint bool
}

type Sprint struct {
	ID, AreaID, ReceiptID, InstanceID  ID
	BoardID, NativeID                  string
	Name, Goal, State                  string
	TimeZone, Provenance, Provider     string
	TeamID                             *ID
	TeamName                           string
	Start, PlannedEnd                  *time.Time
	Closed, HistoryThrough, SnapshotAt *time.Time
	RecordNo                           int
	PlanComplete                       bool
	SnapshotMembers                    *int
	SnapshotIncomplete                 bool
	EstimateUnit                       string
}

type SprintEvent struct {
	SprintID, TaskID, ReceiptID ID
	BoardID, SprintNativeID     string
	NativeID, TaskNativeID      string
	At                          time.Time
	Order, RecordNo             int
	Kind, Status                string
	Estimate                    *float64
}

type SprintTaskRef struct {
	ID         ID
	Key, Title string
}

type SprintTask struct {
	SprintTaskRef
	Relation         string
	Epic             *SprintTaskRef
	EstimateAtStart  *float64
	Planned, Added   bool
	Removed, InScope bool
	Outcome          string
}

type SprintMetrics struct {
	Planned, Completed, Remaining          *int
	AddedTasks, RemovedTasks, ChangedTasks *int
	AddOperations, RemoveOperations        *int
	AddedCompleted                         *int
	CompletionRatio, RemainingRatio        *float64
	PlannedEstimate                        *float64
	EstimatedTasks                         *int
	EstimateUnit, Coverage, CoverageReason string
}

type SprintPoint struct {
	At                       time.Time
	Scope, Done, PlannedDone int
}

type SprintDetail struct {
	Sprint
	ResultAt   *time.Time
	ResultKind string
	Metrics    SprintMetrics
	DueMetrics *SprintMetrics
	Tasks      []SprintTask
	Events     []SprintEvent
	Points     []SprintPoint
}

type SprintPage struct {
	Items         []SprintDetail
	Project       SprintMetrics
	AccessLimited bool
}

type SprintTaskRelation struct {
	ID       ID
	ParentID *ID
	Kind     string
}
