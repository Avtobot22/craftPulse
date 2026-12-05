package view

import (
	"cmp"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// dailyChanges works on the source-authorized events before timeline pagination.
// Keep the latest material change for each object, then pick the three most actionable changes.
func dailyChanges(events []entity.TaskHistoryEvent, asOf time.Time) []entity.TaskHistoryEvent {
	type objectKey struct {
		kind entity.ObjectKind
		id   entity.ID
	}
	type candidate struct{ index, priority int }
	latest := make(map[objectKey]candidate)
	for i := range events {
		e := &events[i]
		priority := dailyPriority(e)
		if priority == 0 || e.EventTime.After(asOf) {
			continue
		}
		k := objectKey{e.Object.Kind, e.Object.ID}
		old, exists := latest[k]
		if !exists || compareHistoryPosition(e.EventTime, e.ID, events[old.index].EventTime, events[old.index].ID) < 0 {
			latest[k] = candidate{i, priority}
		}
	}
	ranked := make([]candidate, 0, len(latest))
	for _, c := range latest {
		ranked = append(ranked, c)
	}
	slices.SortFunc(ranked, func(a, b candidate) int {
		x, y := &events[a.index], &events[b.index]
		return cmp.Or(cmp.Compare(b.priority, a.priority), compareHistoryPosition(x.EventTime, x.ID, y.EventTime, y.ID))
	})
	ranked = ranked[:min(len(ranked), 3)]
	out := make([]entity.TaskHistoryEvent, 0, len(ranked))
	for _, c := range ranked {
		out = append(out, events[c.index])
	}
	return out
}

func dailyPriority(event *entity.TaskHistoryEvent) int {
	switch {
	case event.Kind == "pipeline_finished" && event.After != nil:
		if *event.After == "failed" || *event.After == "failure" {
			return 3
		}
		return 1
	case event.Kind == "link_change" || event.Kind == "reviewer_removed" || event.Kind == "reopened":
		return 3
	case event.Kind == "field_change" && event.Field != nil:
		switch strings.ToLower(*event.Field) {
		case "duedate", "due_date", "blocked", "flagged", "priority", "sprint":
			return 3
		case "status":
			return 2
		}
	case event.Kind == "ready" || event.Kind == "reviewer_assigned" || event.Kind == "review" || event.Kind == "approval" || event.Kind == "merged" || event.Kind == "closed":
		return 1
	}
	return 0
}
