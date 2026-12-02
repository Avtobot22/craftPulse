package entity

const (
	AgingUnknown  = "unknown"
	AgeUnder7d    = "under_7d"
	AgeDays7To13  = "days_7_13"
	AgeDays14To29 = "days_14_29"
	AgeDays30Plus = "days_30_plus"
)

type TaskAgeCell struct {
	Stage, Band string
	Count       int
}

type TaskAgingStatusCount struct {
	Name  string
	Count int
}

type TaskWorkAging struct {
	TaskAgingSnapshot
	InProgress           int
	IncompleteCollection bool
	Cells                []TaskAgeCell
	UnmappedStatuses     []TaskAgingStatusCount
}
