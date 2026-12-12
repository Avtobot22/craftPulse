package view

import (
	"bytes"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// The timeline has already applied source permissions, scope and event filters.
// Aggregate before cursor pagination so opening a week explains the same total.
func summarizeActivity(page *entity.TaskEventPage, from, to, asOf time.Time) {
	const week = 7 * 24 * time.Hour
	day := from.UTC().Truncate(24 * time.Hour)
	monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
	for start := monday; start.Before(to); start = start.Add(week) {
		page.Activity = append(page.Activity, entity.ActivityWeek{Start: start, FinishedRuns: make(map[string]int)})
	}
	seenTasks := make([]map[entity.ID]struct{}, len(page.Activity))
	var latest, lastFailure time.Time
	for i := range page.Items {
		event := &page.Items[i]
		if event.EventTime.After(asOf) {
			continue
		}
		index := int(event.EventTime.Sub(monday) / week)
		bucket := &page.Activity[index]
		switch event.Object.Kind {
		case entity.ObjectTask:
			bucket.Tasks++
			if seenTasks[index] == nil {
				seenTasks[index] = make(map[entity.ID]struct{})
			}
			seenTasks[index][event.Object.ID] = struct{}{}
			bucket.DistinctTasks = len(seenTasks[index])
		case entity.ObjectMergeRequest:
			bucket.MergeRequests++
		case entity.ObjectDocument:
			bucket.Documents++
		case entity.ObjectCIRun, entity.ObjectCIAttempt:
			bucket.CI++
			if isPipelineCompletion(event.Object.Kind, event.Kind) {
				var value string
				if event.After != nil {
					value = *event.After
				}
				outcome := completedPipelineOutcome(value)
				bucket.FinishedRuns[string(outcome)]++
				if outcome == entity.CIFailed && newerRun(event, page.LatestFailedPipeline, lastFailure) {
					ref := event.Object
					page.LatestFailedPipeline, lastFailure = &ref, event.EventTime
				}
			}
			if event.Object.Kind == entity.ObjectCIRun && newerRun(event, page.LatestPipeline, latest) {
				ref := event.Object
				page.LatestPipeline, latest = &ref, event.EventTime
			}
		default:
			continue
		}
	}
}

func isPipelineCompletion(kind entity.ObjectKind, event string) bool {
	return kind == entity.ObjectCIRun && event == "pipeline_finished"
}

func completedPipelineOutcome(value string) entity.CIOutcome {
	switch outcome := entity.CIOutcome(value); outcome {
	case entity.CISuccess, entity.CIFailed, entity.CICanceled, entity.CISkipped:
		return outcome
	default:
		return entity.CIUnknown
	}
}

func newerRun(event *entity.TaskHistoryEvent, prior *entity.ObjectRef, at time.Time) bool {
	return prior == nil || event.EventTime.After(at) || (event.EventTime.Equal(at) && bytes.Compare(event.Object.ID[:], prior.ID[:]) > 0)
}
