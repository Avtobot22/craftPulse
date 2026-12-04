package entity

import (
	"errors"
	"time"
)

var ErrInvalidCursor = errors.New("invalid or expired list cursor")

// GitLabCISource locates a run or job from a selected CI version.
type GitLabCISource struct {
	ObjectID       ID
	Kind           ObjectKind
	NativeID       string
	InstanceURL    string
	RepositoryURL  string
	RepositoryPath string
	ManifestPath   string
}

type MRDetail struct {
	ImportReceiptID *ID
	ReviewWait      *ReviewWait
	Version         MRVersion
	Repository      RepositoryVersion
	AuthorKind      PersonKind
	AuthorName      string
	Links           []LinkResult
	Notes           []AccessNote
	SourceURL       *string
	RequiredCheck   *MRRequiredCheck
}

// MRRequiredCheck identifies a failed attempt of a required job at the current MR head.
type MRRequiredCheck struct {
	RunID, AttemptID  ID
	Job               string
	ConfigFingerprint []byte
	FinishedAt        time.Time
}

type RunSummary struct {
	FirstOutcome    CIOutcome
	AttemptsTotal   int
	RetriedJobs     int
	AllowedFailures int
	UsageSeconds    Point
}

const (
	PipelineReportReceived  = "received"
	PipelineReportMissing   = "missing"
	PipelineReportMalformed = "malformed"
	PipelineReportPartial   = "partial"
)

type PipelineReport struct {
	Kind  string
	State string
}

type PipelineDetail struct {
	ImportReceiptID *ID
	SourceURL       *string
	Reports         []PipelineReport
	Run             CIRun
	Summary         RunSummary
	Metrics         TestCoverageRevision
}

type AttemptQuery struct {
	IssuedAt *time.Time
	Limit    int
	Outcome  CIOutcome
	After    *ID
}

type AttemptList struct {
	SourceURLs   map[ID]string // keyed by attempt ID
	IssuedAt     time.Time
	Items        []CIAttemptVersion
	Next         *ID
	UsageSeconds Point
}
