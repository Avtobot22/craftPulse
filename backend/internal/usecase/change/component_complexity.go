package change

import (
	"context"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// ComponentComplexity reads only the source-authorized components supplied by the caller.
func (u *UseCase) ComponentComplexity(ctx context.Context, org entity.ID, components []entity.Component, entries []entity.ProfileEntry) ([]entity.ComponentComplexity, error) {
	if len(components) == 0 {
		return nil, nil
	}
	profiles := make(map[entity.ID][]entity.ProfileEntry, len(components))
	for _, entry := range entries {
		if entry.AnalysisKind == entity.AnalysisCode && entry.Mode == entity.CheckModeBuiltin && entry.ToolVersions["lizard"] != "" {
			profiles[entry.ComponentID] = append(profiles[entry.ComponentID], entry)
		}
	}
	targets := make([]entity.ComponentComplexityTarget, 0, len(components))
	paths := make(map[entity.ID]string, len(components))
	for i := range components {
		component := &components[i]
		paths[component.ID] = component.PathPrefix
		base := entity.ComponentComplexityTarget{ComponentID: component.ID, AreaID: component.RepositoryAreaID}
		entries := profiles[component.ID]
		if len(entries) == 0 {
			targets = append(targets, base)
		}
		for _, entry := range entries {
			base.Language, base.ProfileID = entry.Language, entry.ProfileID
			targets = append(targets, base)
		}
	}
	rows, err := u.d.Reports.ComponentComplexity(ctx, org, targets)
	for i := range rows {
		rows[i].PathPrefix = paths[rows[i].ComponentID]
	}
	return rows, err
}
