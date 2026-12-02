package view

import (
	"cmp"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Each row is a current task that survived both source visibility checks.
// Counts describe tasks, independently of their size or estimated effort.
func summarizeWorkMix(at time.Time, rows []entity.TaskSummary) *entity.WorkMix {
	out := &entity.WorkMix{AsOf: at, Total: len(rows)}
	counts := map[string]int{}
	missing := 0
	for i := range rows {
		row := &rows[i]
		if row.Type == nil {
			missing++
		} else {
			counts[*row.Type]++
		}
		switch row.Meaning {
		case "active", "wait", "blocked":
			out.InProgress++
		}
		if row.OverTarget != nil {
			out.AssessedTargets++
			if *row.OverTarget {
				out.OverTarget++
			}
		}
	}
	for kind, n := range counts {
		out.Types = append(out.Types, entity.WorkTypeCount{Type: &kind, Count: n})
	}
	slices.SortFunc(out.Types, func(a, b entity.WorkTypeCount) int {
		return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(*a.Type, *b.Type))
	})
	if missing > 0 {
		out.Types = append(out.Types, entity.WorkTypeCount{Count: missing})
	}
	return out
}
