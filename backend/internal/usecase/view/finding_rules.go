package view

import (
	"cmp"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _ruleBreakdownLimit = 8

type (
	ruleKey     struct{ producer, ruleID string }
	findingFile struct {
		area entity.ID
		path string
	}
)

type ruleCounter struct {
	frequency entity.FindingRuleFrequency
	files     map[findingFile]struct{}
}

type ruleBreakdown struct {
	groups       map[ruleKey]*ruleCounter
	unattributed int
}

func openForTriage(state string) bool {
	return state == entity.FindingOpen || state == entity.FindingNewlyObserved
}

func (b *ruleBreakdown) add(f *entity.FindingDetail) {
	key := ruleKey{producer: f.Report.Producer, ruleID: f.Observation.RuleID}
	if key.producer == "" || key.ruleID == "" {
		b.unattributed++
		return
	}
	group := b.groups[key]
	if group == nil {
		group = &ruleCounter{
			frequency: entity.FindingRuleFrequency{Producer: key.producer, RuleID: key.ruleID, FindingKind: f.Kind},
			files:     make(map[findingFile]struct{}),
		}
		b.groups[key] = group
	}
	group.frequency.OpenCount++
	if group.frequency.FindingKind != f.Kind {
		group.frequency.FindingKind = ""
	}
	if f.Observation.Path == "" {
		group.files = nil
	} else if group.files != nil {
		group.files[findingFile{area: f.AreaID, path: f.Observation.Path}] = struct{}{}
	}
}

func (b *ruleBreakdown) result() *entity.FindingRuleBreakdown {
	groups := make([]entity.FindingRuleFrequency, 0, len(b.groups))
	for _, group := range b.groups {
		if group.files != nil {
			group.frequency.AffectedFiles = new(len(group.files))
		}
		groups = append(groups, group.frequency)
	}
	slices.SortFunc(groups, func(a, b entity.FindingRuleFrequency) int {
		return cmp.Or(cmp.Compare(b.OpenCount, a.OpenCount), cmp.Compare(a.Producer, b.Producer), cmp.Compare(a.RuleID, b.RuleID))
	})
	return &entity.FindingRuleBreakdown{
		Groups: groups[:min(len(groups), _ruleBreakdownLimit)], TotalGroups: len(groups), UnattributedFindings: b.unattributed,
	}
}
