package entity

import "time"

// DemoVersion identifies a source revision deployed to one service and environment.
type DemoVersion struct {
	ServiceID   ID
	Environment string
	Revision    string
}

// TaskReadinessDeployment is evidence of a successful rollout linked to a confirmed task change.
type TaskReadinessDeployment struct {
	DemoVersion
	MRID       ID
	AreaID     ID
	SourceURL  string
	OccurredAt time.Time
}

// TaskReadinessChange is a confirmed task-to-MR revision in a service repository.
type TaskReadinessChange struct {
	MRID           ID         `json:"mr_id"`
	AreaID         ID         `json:"area_id"`
	ServiceID      ID         `json:"service_id"`
	SHA            string     `json:"sha"`
	DemoFrom       time.Time  `json:"demo_from"`
	ProductionFrom *time.Time `json:"production_from,omitempty"`
}

// TaskReleaseReadiness describes the evidence available for the selected demo version.
type TaskReleaseReadiness struct {
	DemoVersions      []TaskReadinessDeployment
	Demo              *TaskReadinessDeployment
	Production        *TaskReadinessDeployment
	Tests             []RequirementRun
	Feedback          []TaskDemoFeedback
	CanSubmitFeedback bool
	FeedbackHasMore   bool
}

// TaskDemoFeedback records an author’s feedback on one deployed version.
type TaskDemoFeedback struct {
	DemoVersion
	ID, AuthorID ID
	AuthorName   *string
	CreatedAt    time.Time
	Body         string
}
