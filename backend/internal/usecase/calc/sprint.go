package calc

import (
	"cmp"
	"math"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// SummarizeSprint reduces the visible source facts in event-time order. The exact start is
// inclusive for the frozen plan. Scope changes are in (start, result], including closure.
func (*UseCase) SummarizeSprint(s entity.Sprint, events []entity.SprintEvent, tasks map[entity.ID]entity.SprintTask, now time.Time, hidden bool) entity.SprintDetail {
	out := entity.SprintDetail{Sprint: s, ResultKind: "forecast", Tasks: []entity.SprintTask{}, Events: []entity.SprintEvent{}, Points: []entity.SprintPoint{}}
	if s.State == "closed" {
		out.ResultAt, out.ResultKind = s.Closed, "closed"
	} else if s.Start != nil && !now.Before(*s.Start) && s.State == "active" {
		result := now
		if s.PlannedEnd != nil && s.PlannedEnd.Before(result) {
			result = *s.PlannedEnd
		}
		out.ResultAt = &result
	}
	c := sprintCalculation{SprintDetail: &out, states: make(map[entity.ID]*sprintTaskState)}
	c.calculate(events, tasks, hidden)
	if out.ResultAt != nil && s.PlannedEnd != nil && out.ResultAt.After(*s.PlannedEnd) {
		due := entity.SprintDetail{Sprint: s, ResultAt: s.PlannedEnd}
		calc := sprintCalculation{SprintDetail: &due, states: make(map[entity.ID]*sprintTaskState)}
		calc.calculate(events, tasks, hidden)
		out.DueMetrics = &due.Metrics
	}
	return out
}

type sprintTaskState struct {
	task     entity.SprintTask
	status   string
	measure  *float64
	reopened bool
}

type sprintCalculation struct {
	*entity.SprintDetail
	states      map[entity.ID]*sprintTaskState
	missing     bool
	point       entity.SprintPoint
	adds, drops int
}

func (c *sprintCalculation) calculate(events []entity.SprintEvent, tasks map[entity.ID]entity.SprintTask, hidden bool) {
	out := c.SprintDetail
	sorted := slices.Clone(events)
	slices.SortFunc(sorted, func(a, b entity.SprintEvent) int {
		return cmp.Or(a.At.Compare(b.At), cmp.Compare(a.Order, b.Order), cmp.Compare(a.NativeID, b.NativeID))
	})
	frozen := false
	for i := range sorted {
		event := &sorted[i]
		if event.Kind != "observed" && (out.ResultAt == nil || event.At.After(*out.ResultAt)) {
			continue
		}
		if event.TaskID.IsZero() {
			c.missing = true
			continue
		}
		task, allowed := tasks[event.TaskID]
		if !allowed {
			continue
		}
		afterStart := out.Start != nil && event.At.After(*out.Start)
		if out.PlanComplete && afterStart && !frozen {
			c.freeze()
			frozen = true
		}
		c.apply(event, task, afterStart)
	}
	if out.PlanComplete && out.Start != nil && out.ResultAt != nil && !frozen {
		c.freeze()
	}
	c.finish(hidden)
}

func (c *sprintCalculation) freeze() {
	for _, state := range c.states {
		state.task.Planned = state.task.InScope
		if state.task.Planned {
			state.task.EstimateAtStart = state.measure
			if state.status == "completed" {
				c.point.PlannedDone++
			}
		}
	}
	c.addPoint(*c.Start)
}

func (c *sprintCalculation) apply(e *entity.SprintEvent, task entity.SprintTask, afterStart bool) {
	state, ok := c.states[e.TaskID]
	if !ok {
		state = &sprintTaskState{task: task}
		c.states[e.TaskID] = state
	}
	c.Events = append(c.Events, *e)
	if e.Kind == "observed" {
		if !c.PlanComplete {
			state.task.InScope = true
		}
		return
	}
	before := c.point
	c.adjustPoint(state, -1)
	if e.Status != "" {
		state.reopened = state.reopened || afterStart && state.status == "completed" && e.Status == "open"
		state.status = e.Status
	}
	if e.Estimate != nil || e.Kind == "estimate" {
		state.measure = e.Estimate
	}
	switch e.Kind {
	case "added":
		if afterStart && !state.task.InScope {
			c.adds++
			state.task.Added = true
		}
		state.task.InScope = true
	case "removed":
		if afterStart && state.task.InScope {
			c.drops++
			state.task.Removed = true
		}
		state.task.InScope = false
	}
	c.adjustPoint(state, 1)
	if c.PlanComplete && afterStart && (before.Scope != c.point.Scope || before.Done != c.point.Done || before.PlannedDone != c.point.PlannedDone) {
		c.addPoint(e.At)
	}
}

func (c *sprintCalculation) adjustPoint(state *sprintTaskState, direction int) {
	if state.task.InScope {
		c.point.Scope += direction
		if state.status == "completed" {
			c.point.Done += direction
		}
	}
	if state.task.Planned && state.status == "completed" {
		c.point.PlannedDone += direction
	}
}

func (c *sprintCalculation) addPoint(at time.Time) {
	c.point.At = at
	if last := len(c.Points) - 1; last >= 0 && c.Points[last].At.Equal(at) {
		c.Points[last] = c.point
		return
	}
	c.Points = append(c.Points, c.point)
}

func (c *sprintCalculation) finish(hidden bool) {
	knownPlan := c.PlanComplete && c.Start != nil && c.ResultAt != nil
	history := c.ResultAt != nil && c.HistoryThrough != nil && !c.HistoryThrough.Before(*c.ResultAt)
	knownResult := knownPlan && history
	incompleteStatus := false
	for _, state := range c.states {
		task := &state.task
		if !task.Planned && !task.Added && !task.Removed && !task.InScope {
			continue
		}
		task.Outcome = state.outcome(history)
		incompleteStatus = incompleteStatus || (task.Planned || task.Added) && state.status == ""
		c.Tasks = append(c.Tasks, *task)
	}
	slices.SortFunc(c.Tasks, func(a, b entity.SprintTask) int {
		return cmp.Or(cmp.Compare(a.Key, b.Key), cmp.Compare(a.ID.String(), b.ID.String()))
	})
	reason := ""
	switch {
	case hidden:
		reason = "access_limited"
	case c.missing:
		reason = "task_evidence_unavailable"
	case c.SnapshotIncomplete:
		reason = "snapshot_incomplete"
	case !knownPlan:
		reason = "plan_unconfirmed"
	case !history:
		reason = "history_incomplete"
	case incompleteStatus:
		reason = "state_unconfirmed"
	}
	c.Metrics = sprintTaskMetrics(c.Tasks, c.adds, c.drops, knownPlan && !c.missing, knownResult && !c.missing, !incompleteStatus, reason)
	if c.Metrics.Planned != nil && c.EstimateUnit != "" {
		c.sumEstimates()
	}
	if !knownResult || c.missing {
		c.Points = []entity.SprintPoint{}
	} else {
		c.addPoint(*c.ResultAt)
	}
}

func (c *sprintCalculation) sumEstimates() {
	var estimate float64
	var estimated int
	// Read in task order to keep fractional totals stable on replay.
	for i := range c.Tasks {
		task := &c.Tasks[i]
		if task.Planned && task.EstimateAtStart != nil {
			estimated++
			estimate += *task.EstimateAtStart
		}
	}
	c.Metrics.EstimateUnit = c.EstimateUnit
	c.Metrics.EstimatedTasks = &estimated
	if estimated > 0 && !math.IsInf(estimate, 0) {
		c.Metrics.PlannedEstimate = &estimate
	}
}

func (s *sprintTaskState) outcome(history bool) string {
	switch {
	case !history || s.status == "":
		return "unknown"
	case s.status == "cancelled":
		return "cancelled"
	case s.status == "completed":
		return "completed"
	case s.task.Removed && !s.task.InScope:
		return "removed"
	case s.reopened:
		return "reopened"
	default:
		return "unfinished"
	}
}

func sprintTaskMetrics(tasks []entity.SprintTask, adds, drops int, plan, history, status bool, reason string) entity.SprintMetrics {
	out := entity.SprintMetrics{Coverage: "complete", CoverageReason: reason}
	if reason != "" {
		out.Coverage = "incomplete"
	}
	var planned, completed, extra, added, removed, changed int
	for _, task := range tasks {
		if task.Planned {
			planned++
			if task.Outcome == "completed" {
				completed++
			}
		} else if task.Added && task.InScope && task.Outcome == "completed" {
			extra++
		}
		if task.Added {
			added++
		}
		if task.Removed {
			removed++
		}
		if task.Added || task.Removed {
			changed++
		}
	}
	if plan {
		out.Planned = &planned
	}
	if history {
		out.AddedTasks, out.RemovedTasks, out.ChangedTasks = &added, &removed, &changed
		out.AddOperations, out.RemoveOperations = &adds, &drops
		if status {
			out.Completed, out.Remaining, out.AddedCompleted = &completed, new(planned-completed), &extra
			if planned > 0 {
				out.CompletionRatio = new(float64(completed) / float64(planned))
				out.RemainingRatio = new(float64(planned-completed) / float64(planned))
			} else if reason == "" {
				out.CoverageReason = "empty_plan"
			}
		}
	}
	return out
}

// SummarizeProjectSprints counts normalized identities across the selected board windows.
// Completing an item added to one board cannot fulfill a promise made on a different board.
func (*UseCase) SummarizeProjectSprints(sprints []entity.SprintDetail, limited bool) entity.SprintMetrics {
	if len(sprints) == 0 {
		reason := "no_sprints"
		if limited {
			reason = "access_limited"
		}
		return entity.SprintMetrics{Coverage: "incomplete", CoverageReason: reason}
	}
	byTask := map[entity.ID]entity.SprintTask{}
	plan, history, status := true, true, true
	var adds, drops int
	reason := ""
	for i := range sprints {
		sprint := &sprints[i]
		m := sprint.Metrics
		plan = plan && m.Planned != nil
		history = history && m.AddOperations != nil
		status = status && m.Completed != nil
		if m.AddOperations != nil {
			adds += *m.AddOperations
			drops += *m.RemoveOperations
		}
		if reason == "" && m.Coverage == "incomplete" {
			reason = m.CoverageReason
		}
		for _, t := range sprint.Tasks {
			entry := byTask[t.ID]
			entry.Planned, entry.Added, entry.Removed = entry.Planned || t.Planned, entry.Added || t.Added, entry.Removed || t.Removed
			if t.Outcome == "completed" {
				if t.Planned {
					entry.Outcome = "completed"
				} else if t.Added && t.InScope {
					entry.InScope = true
				}
			}
			byTask[t.ID] = entry
		}
	}
	if limited {
		reason = "access_limited"
	}
	tasks := make([]entity.SprintTask, 0, len(byTask))
	for _, t := range byTask {
		if !t.Planned && t.InScope {
			t.Outcome = "completed"
		}
		tasks = append(tasks, t)
	}
	return sprintTaskMetrics(tasks, adds, drops, plan, history, status, reason)
}
