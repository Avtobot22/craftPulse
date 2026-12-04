package entity

import "time"

// FindingDetail combines a canonical finding with a stored observation and its report.
type FindingDetail struct {
	Confirmation *FindingConfirmation
	FindingIdentity
	Observation FindingOccurrence
	Report      TechnicalReport
	ReportRunID *ID
	ReportKind  string
	ComponentID *ID
	State       string
	Exceptions  []ExceptionVersion
	Actions     []string
	SourceURL   *string
}

type GitLabFindingSource struct {
	InstanceURL   string
	RepositoryURL string
	ProjectPath   string
}

type FindingQuery struct {
	ComponentID, ProjectID, ServiceID ID
	Kind, State, Severity, Sort       string
	Producer, RuleID                  string
	OpenOnly, IncludeRuleBreakdown    bool
	Limit, HistoryDays                int
	After                             *FindingPosition
}

type FindingPosition struct {
	ID          ID
	FirstSeenAt time.Time
	Severity    int
}

type FindingPage struct {
	Lifecycle     *FindingLifecycle
	StateCounts   map[string]int
	RuleBreakdown *FindingRuleBreakdown
	Items         []FindingDetail
	Next          *FindingPosition
	Notes         []AccessNote
}

type FindingRuleBreakdown struct {
	Groups               []FindingRuleFrequency
	TotalGroups          int
	UnattributedFindings int
}

type FindingRuleFrequency struct {
	Producer, RuleID, FindingKind string
	OpenCount                     int
	AffectedFiles                 *int
}

type FindingSelection struct {
	Areas, SecurityAreas []ID
	Components           []ID
	Kind                 string
}

type ComponentFindingCount struct {
	Kind, State string
	Count       int
}

type ComponentCodeFact struct {
	SeriesPoint
	Source, Producer, Language string
	Window                     Window
}

type ComponentOverview struct {
	Component      Component
	RepositoryName string
	FactsReason    string
	Counts         []ComponentFindingCount
	Facts          []ComponentCodeFact
	Functions      []ComponentMeasuredFunction
	GitHistories   []ComponentGitHistory
	CloneReports   []ComponentCloneReport
	Notes          []AccessNote
}

type ComponentMeasurements struct {
	Facts        []ComponentCodeFact
	Functions    []ComponentMeasuredFunction
	GitHistories []ComponentGitHistory
	CloneReports []ComponentCloneReport
}

type ComponentGitHistory struct {
	ReportID  ID
	Language  string
	CommitURL *string
	History   *GitHistory
}

type ComponentMeasuredFunction struct {
	Function      CodeFunction
	Thresholds    *CodeThresholds
	ReportID      ID
	Producer, SHA string
	SourceURL     *string
}

const (
	CloneObserved             = "observed"
	CloneObservedPartial      = "observed_partial"
	CloneNoDuplicates         = "no_duplicates"
	CloneReportUnavailable    = "report_unavailable"
	CloneReportIncomplete     = "report_incomplete"
	CloneScopeUnverified      = "scope_unverified"
	CloneNoAnalyzedLines      = "no_analyzed_lines"
	CloneLocationsUnavailable = "locations_unavailable"
)

type ComponentCloneReport struct {
	ReportID             ID
	SHA, Language, State string
	CommitURL            *string
	Locations            []ComponentCloneLocation
}

type ComponentCloneLocation struct {
	CodeRange
	SourceURL *string
}
