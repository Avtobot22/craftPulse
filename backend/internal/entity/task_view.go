package entity

import "time"

type TaskViewQuery struct {
	WorkMix, WorkAging, Untyped, DeliveryPaths, EpicsOnly bool
	Type                                                  *string
	Project, Team                                         *ID
	Meaning, Sort                                         string
	OverTarget                                            *bool
	Limit                                                 int
	After                                                 *TaskViewCursor
	AgingStage, AgeBand                                   string
	AgingSnapshot                                         *TaskAgingSnapshot
}

type TaskAgingSnapshot struct {
	AsOf      time.Time
	Knowledge int64
}

type TaskViewCursor struct {
	AsOf      time.Time
	Knowledge int64
	ID        ID
	Age       *int
	UpdatedAt *time.Time
	Key       string
}

type TaskListEmptyReason string

const (
	TaskSourceNotConfigured TaskListEmptyReason = "source_not_configured"
	TaskHistoryNotReceived  TaskListEmptyReason = "history_not_received"
)

type WorkTypeCount struct {
	Type  *string
	Count int
}
type WorkMix struct {
	AsOf                                           time.Time
	Total, InProgress, AssessedTargets, OverTarget int
	Types                                          []WorkTypeCount
}
type TaskViewPage struct {
	DeliveryPaths *TaskDeliveryPaths
	WorkAging     *TaskWorkAging
	WorkMix       *WorkMix
	Items         []TaskSummary
	Next          *TaskViewCursor
	Notes         []AccessNote
	EmptyReason   TaskListEmptyReason
}

type TaskSummary struct {
	AssigneeName string
	Version      TaskVersion
	ProjectID    *ID
	TeamID       *ID
	StatusName   string
	SourceURL    *string
	Provider     Provider
	TaskWorkflow
}

type TaskWorkflow struct {
	Meaning    string
	Type       *string
	Size       *string
	AgeSeconds *int
	Target     *TargetVersion
	OverTarget *bool
	Blocked    []TaskBlock
}

type TaskBlock struct {
	From time.Time
	To   *time.Time
}

type RequirementRun struct {
	ID        ID
	SHA, Ref  string
	StartedAt *time.Time
}

type TaskDetail struct {
	ProductionDelivery *TaskProductionDelivery
	RequirementRuns    []RequirementRun
	ImportReceiptID    *ID
	TaskSummary
	Epic         *TaskEpic
	Links        []TaskViewLink
	RelatedTasks []TaskRelated
	Observations []TaskObservation
	Redactions   []string
}

type TaskEpic struct {
	Kind          string
	AsOf          time.Time
	Members       []TaskEpicMember
	Flow          *EpicFlow
	AccessLimited bool
}

type TaskEpicMember struct {
	Task                                ObjectRef
	StatusID, StatusName, StatusMeaning string
	Relation                            string
	ParentTaskID                        *ID
	MergeRequests                       []TaskDeliveryMR
}

type TaskRelated struct {
	Kind, Label string
	To          ObjectRef
}

type TaskViewLink struct {
	Edge LinkEdge
	To   ObjectRef
}

type TaskEventQuery struct {
	Limit int
	After *TaskEventCursor
}

type TaskEventCursor struct {
	AsOf      time.Time
	Knowledge int64
	EventTime time.Time
	ID        ID
}

type ActivityWeek struct {
	FinishedRuns                                       map[string]int
	Start                                              time.Time
	Tasks, DistinctTasks, MergeRequests, CI, Documents int
}

type TaskEventPage struct {
	LatestFailedPipeline *ObjectRef
	Activity             []ActivityWeek
	LatestPipeline       *ObjectRef
	Items                []TaskHistoryEvent
	HistoryFrom          *time.Time
	Sources              []TimelineSource
	Notes                []AccessNote
	Next                 *TaskEventCursor
}

type TaskHistoryEvent struct {
	Object                              ObjectRef
	AreaID                              ID
	Late                                bool
	ID                                  ID
	Kind                                string
	Field, Before, After                *string
	AccountID                           *ID
	ActorKind                           PersonKind
	ActorName                           string
	BeforeAccountID, AfterAccountID     *ID
	BeforeAccountName, AfterAccountName string
	EventTime, ObservedAt               time.Time
	EventOffsetS                        int
	ObservedVia                         ObservedVia
}

type ProjectTimelineQuery struct {
	Daily    bool
	Activity bool
	TaskEventQuery
	From, To        time.Time
	RevisionID      *ID
	ActorKind       PersonKind
	ObjectKind      ObjectKind
	PipelineOutcome CIOutcome
}

type TimelineSource struct {
	ConnectionID ID
	Provider     Provider
	HistoryFrom  *time.Time
	Completeness string
}

// TimelineFact is an event projected from CI or document versions by normalize.
// For an attempt, RunID identifies the pipeline to which the event belongs.
type TimelineFact struct {
	ID, ObjectID, AreaID, InstanceID, RunID                  ID
	ObjectKind                                               ObjectKind
	Kind, NativeID, ParentNativeID, DisplayKey, Title, Value string
	ProjectPath                                              string
	EventTime, ObservedAt                                    time.Time
	EventOffsetS                                             int
	ObservedVia                                              ObservedVia
}

type TimelineFactQuery struct {
	From, To  time.Time
	Runs      []ID
	Kind      ObjectKind
	Knowledge int64
}

type TimelinePublication struct {
	TeamID            ID
	AsOf, PublishedAt time.Time
	Knowledge         int64
}
