package entity

import (
	"encoding/json"
	"strings"
	"time"
)

const (
	PlanGoalFirst    = "goal_first"
	PlanUnblockFirst = "unblock_first"
	PlanningDraft    = "draft"
	PlanningOpen     = "open"
	PlanningDecided  = "decided"
)

type PlanTaskChoice struct {
	ID          ID
	Priority    string
	GoalAligned bool
}

type PlanEdge struct {
	Task, Prerequisite ID
}

type PlanInput struct {
	Title, Goal  string
	Sprint       *ID
	Slots        int
	Tasks        []PlanTaskChoice
	Dependencies []PlanEdge
}

type PlanningTask struct {
	ID                                   ID
	Key, Title, Priority, PrioritySource string
}

type PlanningTaskFacts struct {
	Task                                            PlanningTask
	InProject, Done, Cancelled, UnknownDependencies bool
	Prerequisites, Dependents                       []ID
}

type PlanningSprint struct {
	ID         ID
	Name, Goal string
}

type PlanningDependency struct {
	Task, Prerequisite PlanningTask
	Source             string
	Satisfied          bool
}

type PlanningOption struct {
	Key             string
	Tasks, Deferred []PlanningTask
	GoalCount       int
}

type PlanComparison struct {
	Sprint       *PlanningSprint
	Goal         string
	Slots        int
	Dependencies []PlanningDependency
	Unavailable  []PlanningTask
	Options      []PlanningOption
}

type PlanningOwner struct {
	ID   ID
	Name string
}

type PlanningDecisionInput struct {
	Owner    *ID
	Deadline *time.Time
	Option   string
}

type PlanningItem struct {
	ID           ID
	Title        string
	CreatedAt    time.Time
	InputHash    [32]byte
	Input        PlanInput
	Comparison   PlanComparison
	Owner        *PlanningOwner
	Deadline     *time.Time
	ChosenOption string
	DecidedAt    *time.Time
	CanDecide    bool
}

func (item *PlanningItem) State() string {
	if item.ChosenOption != "" {
		return PlanningDecided
	}
	if item.Owner != nil {
		return PlanningOpen
	}
	return PlanningDraft
}

type ProjectPlanning struct {
	CanManage, TasksTruncated bool
	Sprint                    *PlanningSprint
	Tasks                     []PlanningTask
	Items                     []PlanningItem
	Owners                    []PlanningOwner
}

func SourcePlanningPriority(raw []byte) string {
	var fields map[string]string
	if json.Unmarshal(raw, &fields) != nil {
		return ""
	}
	for _, key := range []string{"priority.name", "priority"} {
		if value := strings.TrimSpace(fields[key]); value != "" {
			return value
		}
	}
	return ""
}
