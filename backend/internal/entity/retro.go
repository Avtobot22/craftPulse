package entity

import "time"

const RetroObservation = 48 * time.Hour

// RetroPeriodInput identifies a visible sprint or a half-open calendar interval.
type RetroPeriodInput struct {
	SprintID *ID
	From, To *time.Time
}

type RetroInput struct {
	EvidenceMR         ID
	Change, Hypothesis string
	Baseline, FollowUp RetroPeriodInput
}

type RetroPeriod struct {
	SprintID   *ID
	SprintName string
	From, To   time.Time
}

type RetroEvidence struct {
	MRID, AreaID   ID
	Title, HeadSHA string
	Kind           ReviewWaitKind
	Since          time.Time
	WaitSeconds    int64
	FallbackOpen   bool
	ObservedAt     time.Time
	EventID        *ID
}

type RetroSample struct {
	Coverage                                        string
	Eligible, Measured, Responded, Missing, Pending int
	ResponseRate, MedianSeconds                     *float64
	HistoryIncomplete                               bool
}

type RetroComparison struct {
	Method, ResponseKind                  string
	ObservationSeconds, KnowledgeSequence int64
	MeasuredAt, ObservationEndsAt         time.Time
	Baseline, FollowUp                    RetroSample
	ResponseRateDelta, MedianSecondsDelta *float64
	LowSample                             bool
}

// RetroDecisionInput is the team's decision about adopting the tested change.
type RetroDecisionInput struct {
	Outcome, Reason string
}

type RetroDecision struct {
	RetroDecisionInput
	DecidedAt time.Time
	DecidedBy ID
}

type RetroExperiment struct {
	ID, ProjectID, CreatedBy ID
	CreatedAt                time.Time
	Input                    RetroInput
	Evidence                 RetroEvidence
	Baseline, FollowUp       RetroPeriod
	Comparison               *RetroComparison
	Decision                 *RetroDecision
	// Restricted records the source ACL grants needed to show the frozen result.
	Restricted []ID
}

type RetroPage struct {
	Items         []RetroExperiment
	Next          *ID
	AccessLimited bool
	CanManage     bool
}

// RetroSource is the review area and the current ACLs of a reader.
type RetroSource struct {
	AreaID  ID
	Scope   Scope
	Limited bool
}
