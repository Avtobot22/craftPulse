package entity

import "time"

// EpicFlowMembership describes only the candidate's direct relation to the epic.
type EpicFlowMembership string

const (
	EpicMembershipUnknown EpicFlowMembership = ""
	EpicMembershipOutside EpicFlowMembership = "outside"
	EpicMembershipInside  EpicFlowMembership = "inside"
)

// EpicFlowCompletion is based on the configured workflow semantics at the read cut.
type EpicFlowCompletion string

const (
	EpicCompletionUnknown  EpicFlowCompletion = ""
	EpicCompletionOpen     EpicFlowCompletion = "open"
	EpicCompletionDone     EpicFlowCompletion = "done"
	EpicCompletionTerminal EpicFlowCompletion = "terminal"
)

type (
	EpicFlowParentChange struct{ Before, After EpicFlowMembership }
	EpicFlowStatusChange struct{ Before, After EpicFlowCompletion }
)

// EpicFlowChange retains the source time and change identity, with one field per fact.
type EpicFlowChange struct {
	At       time.Time
	EventID  ID
	EventKey string
	Parent   *EpicFlowParentChange
	Status   *EpicFlowStatusChange
}

// EpicFlowTaskFacts are source-authorized direct candidates, including former children.
// HistoryFrom is non-nil only when the change stream is continuous from that moment
// through the cut or the end of EvidencePeriod. The current snapshot is valid only at
// the end of the last period. It anchors earlier unchanged state only when
// continuous evidence reaches the cut from the date being read.
type EpicFlowTaskFacts struct {
	Task              ObjectRef
	CreatedAt         time.Time
	CreatedEventID    ID
	HistoryFrom       *time.Time
	EvidencePeriod    *Period
	CurrentMembership EpicFlowMembership
	CurrentCompletion EpicFlowCompletion
	Changes           []EpicFlowChange
}

// EpicFlowInput bounds the event interval [From, To). Complete means the source
// supplied the authorized candidate set without gaps or truncation. EvidencePeriod
// limits when that candidate set and the archived histories support a dated snapshot.
type EpicFlowInput struct {
	From, To       time.Time
	Complete       bool
	Tasks          []EpicFlowTaskFacts
	EvidencePeriod *Period
}

type EpicFlow struct {
	From, To time.Time
	Partial  bool
	Periods  []EpicFlowPeriod
	Weeks    []EpicFlowPeriod
}

// EpicFlowPeriod covers a UTC calendar month or Monday-based week. Scope and Done describe
// the end of the period when known. Progress is Done/Scope and is absent for
// empty or unknown scope. Events represent observed changes and can be partial.
type EpicFlowPeriod struct {
	From, To                                  time.Time
	Created, Added, Removed, Closed, Reopened int
	Scope, Done                               *int
	Progress                                  *float64
	Partial                                   bool
	Events                                    []EpicFlowEvent
	SnapshotMembers                           *[]EpicFlowSnapshotMember
	ReopenRate                                EpicFlowReopenRate
}

// EpicFlowReopenRate counts unique visible tasks first completed in the epic.
// Denominator includes mature tasks with a fully observed follow-up. Value is
// absent when the cohort is partial or the denominator is zero.
type EpicFlowReopenRate struct {
	FollowUpDays int
	Numerator    int
	Denominator  int
	Immature     int
	Incomplete   int
	Partial      bool
	Value        *float64
}

// EpicFlowSnapshotMember is one visible task in a verified period-end denominator.
type EpicFlowSnapshotMember struct {
	Task                    ObjectRef
	Done                    bool
	TerminalWithoutDelivery bool
}

type EpicFlowEventKind string

const (
	EpicFlowCreated  EpicFlowEventKind = "created"
	EpicFlowAdded    EpicFlowEventKind = "added"
	EpicFlowRemoved  EpicFlowEventKind = "removed"
	EpicFlowClosed   EpicFlowEventKind = "closed"
	EpicFlowReopened EpicFlowEventKind = "reopened"
)

// EpicFlowEvent names a visible task and the canonical change behind the result.
// A creation reconstructed from a continuous stream cites its parent change.
type EpicFlowEvent struct {
	Task    ObjectRef
	At      time.Time
	Kind    EpicFlowEventKind
	EventID ID
}
