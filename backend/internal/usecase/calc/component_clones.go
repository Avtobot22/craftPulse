package calc

import (
	"io/fs"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func componentCloneEvidence(report *entity.CodeReport) entity.ComponentCloneReport {
	if report == nil {
		return entity.ComponentCloneReport{State: entity.CloneReportUnavailable}
	}
	for _, group := range report.Facts.Groups {
		locations := make([]entity.ComponentCloneLocation, 0, 2)
		for _, member := range group.Members {
			if !fs.ValidPath(member.Path) || member.Path == "." || strings.Contains(member.Path, "\\") ||
				member.Start < 1 || member.End < member.Start ||
				(len(locations) > 0 && locations[0].CodeRange == member) {
				continue
			}
			locations = append(locations, entity.ComponentCloneLocation{CodeRange: member})
			if len(locations) == 2 {
				state := entity.CloneObserved
				if report.Completeness != "complete" {
					state = entity.CloneObservedPartial
				}
				return entity.ComponentCloneReport{State: state, Locations: locations}
			}
		}
	}
	switch {
	case len(report.Facts.Groups) > 0:
		return entity.ComponentCloneReport{State: entity.CloneLocationsUnavailable}
	case report.Completeness != "complete":
		return entity.ComponentCloneReport{State: entity.CloneReportIncomplete}
	case report.Facts.PhysicalLines == nil:
		return entity.ComponentCloneReport{State: entity.CloneScopeUnverified}
	case *report.Facts.PhysicalLines <= 0:
		return entity.ComponentCloneReport{State: entity.CloneNoAnalyzedLines}
	default:
		return entity.ComponentCloneReport{State: entity.CloneNoDuplicates}
	}
}
