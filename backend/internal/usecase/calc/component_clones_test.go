package calc

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestComponentCloneEvidence(t *testing.T) {
	t.Parallel()

	first := entity.CodeRange{Path: "a.go", Start: 5, End: 10}
	second := entity.CodeRange{Path: "b.go", Start: 8, End: 13}
	groups := []entity.CloneGroup{{Members: []entity.CodeRange{{Path: "../outside.go", Start: 1, End: 2}, first, first, second}}}
	for _, tc := range []struct {
		name, state string
		report      *entity.CodeReport
	}{
		{name: "missing report", state: entity.CloneReportUnavailable},
		{name: "partial without groups", state: entity.CloneReportIncomplete, report: &entity.CodeReport{Completeness: "partial"}},
		{name: "unknown scope", state: entity.CloneScopeUnverified, report: &entity.CodeReport{Completeness: "complete"}},
		{name: "zero lines", state: entity.CloneNoAnalyzedLines, report: &entity.CodeReport{Completeness: "complete", Facts: entity.CodeFacts{PhysicalLines: new(int64(0))}}},
		{name: "no duplicates in measured scope", state: entity.CloneNoDuplicates, report: &entity.CodeReport{Completeness: "complete", Facts: entity.CodeFacts{PhysicalLines: new(int64(7))}}},
		{name: "cannot form a pair", state: entity.CloneLocationsUnavailable, report: &entity.CodeReport{Completeness: "complete", Facts: entity.CodeFacts{Groups: []entity.CloneGroup{{Members: []entity.CodeRange{first, first}}}}}},
		{name: "two distinct locations", state: entity.CloneObserved, report: &entity.CodeReport{Completeness: "complete", Facts: entity.CodeFacts{Groups: groups}}},
		{name: "two locations in a partial report", state: entity.CloneObservedPartial, report: &entity.CodeReport{Completeness: "partial", Facts: entity.CodeFacts{Groups: groups}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := componentCloneEvidence(tc.report)
			require.Equal(t, tc.state, got.State)
			if tc.state == entity.CloneObserved || tc.state == entity.CloneObservedPartial {
				require.Equal(t, []entity.ComponentCloneLocation{{CodeRange: first}, {CodeRange: second}}, got.Locations)
			} else {
				require.Empty(t, got.Locations)
			}
		})
	}
}
