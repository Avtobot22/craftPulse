package view

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestFindingRulesSourceAndFiles(t *testing.T) {
	t.Parallel()
	b := &ruleBreakdown{groups: make(map[ruleKey]*ruleCounter)}
	add := func(producer, path, kind string, area entity.ID) {
		b.add(&entity.FindingDetail{
			FindingIdentity: entity.FindingIdentity{AreaID: area, Kind: kind},
			Observation:     entity.FindingOccurrence{RuleID: "shared-rule", Path: path},
			Report:          entity.TechnicalReport{Producer: producer},
		})
	}
	add("lint-a", "main.go", entity.FindingCode, entity.ID{1})
	add("lint-a", "main.go", entity.FindingCode, entity.ID{1})
	add("lint-a", "main.go", entity.FindingDocs, entity.ID{2})
	add("lint-b", "main.go", entity.FindingCode, entity.ID{1})
	add("lint-b", "", entity.FindingCode, entity.ID{1})
	add("", "notes.md", entity.FindingDocs, entity.ID{1})
	out := b.result()
	require.Len(t, out.Groups, 2)
	assert.Equal(t, 1, out.UnattributedFindings)
	assert.Equal(t, entity.FindingRuleFrequency{Producer: "lint-a", RuleID: "shared-rule", OpenCount: 3, AffectedFiles: new(2)}, out.Groups[0])
	assert.Equal(t, entity.FindingRuleFrequency{Producer: "lint-b", RuleID: "shared-rule", FindingKind: entity.FindingCode, OpenCount: 2}, out.Groups[1])
	assert.True(t, openForTriage(entity.FindingOpen))
	assert.True(t, openForTriage(entity.FindingNewlyObserved))
	assert.False(t, openForTriage(entity.FindingResolved))
	assert.False(t, openForTriage(entity.ExceptionAcceptedRisk))
}
