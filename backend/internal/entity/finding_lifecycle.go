package entity

import "time"

// FindingHistory contains source observations and explicit human decisions for one visible finding.
// A sample distinguishes confirmed absence from unknown identity, incomplete reports and skipped scope.
type FindingHistory struct {
	Samples   []FindingHistorySample
	Decisions []FindingHumanDecision
	Limited   bool
}

// FindingHistorySample is an observation from the selected default-branch report stream.
type FindingHistorySample struct {
	ReportID                   ID
	At                         time.Time
	SHA, Provenance            string
	Present, Moved, Observable bool
}

// FindingHumanDecision is an audited disposition with its effective interval when applicable.
type FindingHumanDecision struct {
	DecisionID               ID
	At                       time.Time
	Kind                     string
	Approved                 bool
	EffectiveFrom, ExpiresAt *time.Time
	WithdrawnAt              *time.Time
}

// FindingLifecycle contains metrics from one explicit period and visibility cut.
type FindingLifecycle struct {
	Window  Window
	Metrics []ScopedMetric
}

// FindingHumanConfirmed identifies a positive disposition that leaves the finding open.
const FindingHumanConfirmed = "confirmed"

// FindingConfirmation is a person's triage of one exact source observation.
// This records a positive disposition without changing or suppressing the finding.
type FindingConfirmation struct {
	ID, FindingID, ReportID, ActorID, Key ID
	At                                    time.Time
	KnownSeq                              int64
}
