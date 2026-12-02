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
		page.Activity = append(page.Activity, entity.ActivityWeek{Start: start})
	}
	var latest time.Time
	for i := range page.Items {
		event := &page.Items[i]
		if event.EventTime.After(asOf) {
			continue
		}
		bucket := &page.Activity[int(event.EventTime.Sub(monday)/week)]
		switch event.Object.Kind {
		case entity.ObjectTask:
			bucket.Tasks++
		case entity.ObjectMergeRequest:
			bucket.MergeRequests++
		case entity.ObjectDocument:
			bucket.Documents++
		case entity.ObjectCIRun, entity.ObjectCIAttempt:
			bucket.CI++
			if event.Object.Kind == entity.ObjectCIRun && (page.LatestPipeline == nil || event.EventTime.After(latest) ||
				(event.EventTime.Equal(latest) && bytes.Compare(event.Object.ID[:], page.LatestPipeline.ID[:]) > 0)) {
				ref := event.Object
				page.LatestPipeline, latest = &ref, event.EventTime
			}
		}
	}
}
