package view

import (
	"cmp"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _daySeconds = 24 * 60 * 60

func taskAgingStage(row *entity.TaskSummary) string {
	switch row.Meaning {
	case entity.MeaningBlocked:
		return entity.MeaningBlocked
	case entity.MeaningActive, entity.MeaningWait:
		if slices.ContainsFunc(row.Blocked, func(b entity.TaskBlock) bool { return b.To == nil }) {
			return entity.MeaningBlocked
		}
		return row.Meaning
	case entity.MeaningIntake, entity.MeaningDone, entity.MeaningCancelled, entity.MeaningDuplicate:
		return ""
	default:
		return entity.AgingUnknown
	}
}

func taskAgeBand(age *int) string {
	switch {
	case age == nil || *age < 0:
		return entity.AgingUnknown
	case *age < 7*_daySeconds:
		return entity.AgeUnder7d
	case *age < 14*_daySeconds:
		return entity.AgeDays7To13
	case *age < 30*_daySeconds:
		return entity.AgeDays14To29
	default:
		return entity.AgeDays30Plus
	}
}

func matchesTaskAging(row *entity.TaskSummary, stage, band string) bool {
	if stage == "" && band == "" {
		return true
	}
	actual := taskAgingStage(row)
	if stage != "" && stage != actual {
		return false
	}
	return band == "" || (actual != "" && actual != entity.AgingUnknown && taskAgeBand(row.AgeSeconds) == band)
}

func summarizeTaskAging(cut taskCut, collection []entity.AreaCollection, rows []entity.TaskSummary) *entity.TaskWorkAging {
	out := &entity.TaskWorkAging{
		TaskAgingSnapshot: entity.TaskAgingSnapshot{AsOf: cut.asOf, Knowledge: cut.seq},
		IncompleteCollection: slices.ContainsFunc(collection, func(source entity.AreaCollection) bool {
			return source.Completeness != "complete" || source.LastErrorCode != ""
		}),
	}
	type cell struct{ stage, band string }
	counts := map[cell]int{}
	unmapped := map[string]int{}
	for i := range rows {
		row := &rows[i]
		stage := taskAgingStage(row)
		switch stage {
		case "":
			continue
		case entity.AgingUnknown:
			unmapped[row.StatusName]++
		default:
			out.InProgress++
			counts[cell{stage, taskAgeBand(row.AgeSeconds)}]++
		}
	}
	for _, stage := range []string{entity.MeaningActive, entity.MeaningWait, entity.MeaningBlocked} {
		for _, band := range []string{entity.AgeUnder7d, entity.AgeDays7To13, entity.AgeDays14To29, entity.AgeDays30Plus, entity.AgingUnknown} {
			out.Cells = append(out.Cells, entity.TaskAgeCell{Stage: stage, Band: band, Count: counts[cell{stage, band}]})
		}
	}
	for name, count := range unmapped {
		out.UnmappedStatuses = append(out.UnmappedStatuses, entity.TaskAgingStatusCount{Name: name, Count: count})
	}
	slices.SortFunc(out.UnmappedStatuses, func(a, b entity.TaskAgingStatusCount) int {
		return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(a.Name, b.Name))
	})
	return out
}
