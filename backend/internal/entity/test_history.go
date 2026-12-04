package entity

import "time"

type TestHistoryQuery struct {
	Kind  string
	ID    ID
	Month time.Time
}

type TestHistoryMonth struct {
	Month string `json:"month"`
	Runs  int64  `json:"runs"`
	Seen  int64  `json:"seen"`
	Added int64  `json:"added"`
}

type TestAttention struct {
	CaseID       ID        `json:"case_id"`
	Name         string    `json:"name"`
	Repository   string    `json:"repository"`
	FailedRuns   int64     `json:"failed_runs"`
	LastFailure  ID        `json:"last_failure"`
	FailedAt     time.Time `json:"failed_at"`
	MixedFailure *ID       `json:"mixed_failure"`
	MixedPass    *ID       `json:"mixed_pass"`
}
type TestCaseProfile struct {
	Jobs       []string `json:"jobs"`
	CaseID     ID       `json:"case_id"`
	Name       string   `json:"name"`
	Repository string   `json:"repository"`
	Config     string   `json:"config"`
	LatestRun  ID       `json:"latest_run"`
	Executions int64    `json:"executions"`
	Failures   int64    `json:"failures"`
	Runs       int64    `json:"runs"`
	Timed      int64    `json:"timed"`
	P50MS      *int64   `json:"p50_ms"`
	P95MS      *int64   `json:"p95_ms"`
	MaxMS      *int64   `json:"max_ms"`
}
type TestHistory struct {
	MappedCases                            int64
	CaseProfiles                           []TestCaseProfile
	Attention                              []TestAttention
	Months                                 []TestHistoryMonth
	Reports, Cases, NewCases, FailingCases int64
	Limited                                bool
	Coverage                               []CoverageChange
}

type CoverageChange struct {
	Repository string          `json:"repository"`
	Ref        string          `json:"ref"`
	Path       string          `json:"path"`
	Producer   string          `json:"producer"`
	Current    CoverageSample  `json:"current"`
	Previous   *CoverageSample `json:"previous"`
}

type CoverageSample struct {
	Run     ID        `json:"run"`
	At      time.Time `json:"at"`
	Covered int64     `json:"covered"`
	Total   int64     `json:"total"`
}
