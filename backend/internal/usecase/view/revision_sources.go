package view

import (
	"context"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) revisionSourceNames(ctx context.Context, s entity.Subject, scope entity.Scope, team entity.ID,
	revision entity.CalcRevision, inputs []entity.RevisionInput,
) (map[string]string, error) {
	wanted := map[string]bool{}
	for _, input := range inputs {
		if input.Kind == entity.InputKindWatermark {
			wanted[input.ID] = true
		}
	}
	if len(wanted) == 0 {
		return nil, nil
	}
	org := s.OrganizationID
	structure, err := u.taskStructure(ctx, org, scope, revision.AsOf)
	if err != nil {
		return nil, err
	}
	var areas []entity.ID
	for area, projects := range structure.projects {
		if slices.ContainsFunc(projects, func(project entity.ID) bool { return slices.Contains(structure.teams[project], team) }) {
			areas = append(areas, area)
		}
	}
	if len(areas) == 0 {
		return nil, nil
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: _operationRevision, Areas: areas})
	if err != nil || len(visible.Areas()) == 0 {
		return nil, err
	}
	connections, err := u.d.Instances.SourceConnections(ctx, org)
	if err != nil {
		return nil, err
	}
	return visibleRevisionSourceNames(wanted, visible, connections), nil
}

func visibleRevisionSourceNames(wanted map[string]bool, visible entity.Scope, connections []entity.SourceConnection) map[string]string {
	// An area can have more than one connection. Its access verdict does not
	// identify which individual connection names the reader may see in that case.
	counts := map[entity.ID]int{}
	for _, connection := range connections {
		for _, area := range connection.Areas {
			counts[area]++
		}
	}
	out := map[string]string{}
	for _, connection := range connections {
		id := connection.ID.String()
		if wanted[id] && slices.ContainsFunc(connection.Areas, func(area entity.ID) bool { return visible.Area(area) && counts[area] == 1 }) {
			out[id] = connection.Name
		}
	}
	return out
}
