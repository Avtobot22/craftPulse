package entity

import "time"

type TestHistoryQuery struct {
	Kind  string
	ID    ID
	Month time.Time
}

type TestHistory struct {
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
