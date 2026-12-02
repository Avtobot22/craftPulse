package entity

const (
	ComplexityMeasured       = "measured"
	ComplexityProfileMissing = "profile_missing"
	ComplexityBranchMissing  = "branch_missing"
	ComplexityReportMissing  = "report_missing"
	ComplexityIncomplete     = "report_incomplete"
	ComplexityThreshold      = "threshold_missing"
	ComplexityNoFunctions    = "no_analyzed_functions"
)

// ComponentComplexityTarget belongs to the confirmed project matrix in a readable repository.
type ComponentComplexityTarget struct {
	ComponentID, AreaID ID
	Language, ProfileID string
}

type ComponentComplexity struct {
	ComponentID      ID
	PathPrefix       string
	RepositoryName   string
	Language, Branch string
	State, SHA       string
	RunID            *ID
	Measured, Above  *int
	Threshold        *int
}
