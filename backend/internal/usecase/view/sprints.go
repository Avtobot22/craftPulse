package view

import (
	"context"
	"maps"
	"slices"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type SprintStore interface {
	ReadSprints(context.Context, entity.ID, []entity.ID, int64, entity.SprintQuery) ([]entity.Sprint, error)
	ReadSprintEvents(context.Context, entity.ID, []entity.ID, int64) ([]entity.SprintEvent, error)
	SprintTaskRelations(context.Context, entity.ID, []entity.ID, int64) ([]entity.SprintTaskRelation, error)
}

func (u *UseCase) ListSprints(ctx context.Context, s entity.Subject, scope entity.Scope, q entity.SprintQuery) (entity.SprintPage, error) {
	const operation = "listSprints"
	org := s.OrganizationID
	cut, err := u.taskCut(ctx, org, nil)
	if err != nil {
		return entity.SprintPage{}, err
	}
	st, err := u.taskStructure(ctx, org, scope, cut.asOf)
	if err != nil {
		return entity.SprintPage{}, err
	}
	areas, err := u.listTrackerAreas(ctx, org, st, entity.TaskViewQuery{Project: q.Project})
	if err != nil {
		return entity.SprintPage{}, err
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: operation, Areas: areas})
	if err != nil {
		return entity.SprintPage{}, err
	}
	limited := slices.ContainsFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	areas = slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	var sprints []entity.Sprint
	if err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		sprints, err = u.d.Sprints.ReadSprints(ctx, org, areas, cut.seq, q)
		return err
	}); err != nil {
		return entity.SprintPage{}, err
	}

	// A connected project can be visible while an individual board is private.
	ids, boards := sprintBoards(sprints)
	if len(boards) > 0 {
		visible, err = u.d.SourceRights.Decide(ctx, s, visible, entity.SourceQuery{Operation: operation, Objects: boards})
		if err != nil {
			return entity.SprintPage{}, err
		}
		allowed := visible.Objects()
		sprints = slices.DeleteFunc(sprints, func(row entity.Sprint) bool {
			board, ok := ids[row.ID]
			closed := ok && !slices.Contains(allowed, board)
			limited = limited || closed
			return closed
		})
	}
	return u.sprintDetails(ctx, s, visible, cut, sprints, limited)
}

func sprintBoards(sprints []entity.Sprint) (map[entity.ID]entity.ID, []entity.RestrictedObject) {
	ids := make(map[entity.ID]entity.ID)
	boards := make(map[entity.ID]entity.RestrictedObject)
	for i := range sprints {
		row := &sprints[i]
		if row.Provenance != "connector" {
			continue
		}
		id := entity.ID(uuid.NewSHA1(uuid.UUID(row.AreaID), []byte("sprint-board:"+row.BoardID)))
		ids[row.ID] = id
		boards[id] = entity.RestrictedObject{ID: id, AreaID: row.AreaID, Kind: entity.ObjectSprintBoard, NativeID: row.BoardID}
	}
	return ids, slices.Collect(maps.Values(boards))
}

func (u *UseCase) sprintDetails(ctx context.Context, s entity.Subject, scope entity.Scope, cut taskCut, sprints []entity.Sprint, limited bool) (entity.SprintPage, error) {
	org := s.OrganizationID
	ids := make([]entity.ID, 0, len(sprints))
	bySprint := make(map[entity.ID]*entity.Sprint)
	for i := range sprints {
		row := &sprints[i]
		ids = append(ids, row.ID)
		bySprint[row.ID] = row
	}
	var events []entity.SprintEvent
	if err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		events, err = u.d.Sprints.ReadSprintEvents(ctx, org, ids, cut.seq)
		return err
	}); err != nil {
		return entity.SprintPage{}, err
	}
	events = keepReadySprintSnapshots(events, bySprint)
	areas := make(map[entity.ID]entity.ID)
	for i := range events {
		e := &events[i]
		if !e.TaskID.IsZero() {
			areas[e.TaskID] = bySprint[e.SprintID].AreaID
		}
	}
	tasks, err := u.sprintTaskRefs(ctx, s, scope, cut, areas)
	if err != nil {
		return entity.SprintPage{}, err
	}
	eventsBySprint := make(map[entity.ID][]entity.SprintEvent)
	hidden := make(map[entity.ID]bool)
	for i := range events {
		e := &events[i]
		_, allowed := tasks[e.TaskID]
		if !allowed && !e.TaskID.IsZero() {
			row := bySprint[e.SprintID]
			// Facts outside a closed sprint's result are outside this response.
			if row.Closed == nil || !e.At.After(*row.Closed) || e.Kind == "observed" {
				hidden[e.SprintID] = true
			}
			continue
		}
		eventsBySprint[e.SprintID] = append(eventsBySprint[e.SprintID], *e)
	}
	out := entity.SprintPage{Items: make([]entity.SprintDetail, 0, len(sprints)), AccessLimited: limited}
	for i := range sprints {
		row := &sprints[i]
		partial := hidden[row.ID]
		out.Items = append(out.Items, u.d.Tasks.Calculator.SummarizeSprint(*row, eventsBySprint[row.ID], tasks, cut.asOf, partial))
		out.AccessLimited = out.AccessLimited || partial
	}
	out.Project = u.d.Tasks.Calculator.SummarizeProjectSprints(out.Items, out.AccessLimited)
	return out, nil
}

// Sprint metadata is recorded on the last page. Normalization of older pages can
// complete later, so publish the snapshot only once every member is available.
func keepReadySprintSnapshots(events []entity.SprintEvent, sprints map[entity.ID]*entity.Sprint) []entity.SprintEvent {
	members := make(map[entity.ID]int)
	for i := range events {
		if e := &events[i]; e.Kind == "observed" {
			members[e.SprintID]++
		}
	}
	for id, sprint := range sprints {
		sprint.SnapshotIncomplete = sprint.SnapshotMembers != nil && members[id] != *sprint.SnapshotMembers
	}
	return slices.DeleteFunc(events, func(e entity.SprintEvent) bool {
		return e.Kind == "observed" && sprints[e.SprintID].SnapshotIncomplete
	})
}

func (u *UseCase) sprintTaskRefs(ctx context.Context, s entity.Subject, scope entity.Scope, cut taskCut, areas map[entity.ID]entity.ID) (map[entity.ID]entity.SprintTask, error) {
	visible, err := u.sprintVisibleTasks(ctx, s, scope, slices.Collect(maps.Keys(areas)), areas)
	if err != nil {
		return nil, err
	}
	relations, err := u.sprintRelations(ctx, s.OrganizationID, visible, cut.seq)
	if err != nil {
		return nil, err
	}
	ancestors, err := u.sprintAncestors(ctx, s, scope, cut, visible, relations)
	if err != nil {
		return nil, err
	}
	out := make(map[entity.ID]entity.SprintTask, len(visible))
	for id, end := range visible {
		relation := relations[id]
		kind := relation.Kind
		if kind == "" {
			kind = "task"
		}
		row := entity.SprintTask{SprintTaskRef: sprintTaskRef(end), Relation: kind}
		if relation.ParentID != nil {
			row.Epic = ancestors[*relation.ParentID]
		}
		out[id] = row
	}
	return out, nil
}

func sprintTaskRef(end entity.LinkEnd) entity.SprintTaskRef {
	return entity.SprintTaskRef{ID: end.ID, Key: taskRefKey(end.DisplayKey), Title: taskRefKey(end.Title)}
}

func (u *UseCase) sprintAncestors(ctx context.Context, s entity.Subject, scope entity.Scope, cut taskCut, visible map[entity.ID]entity.LinkEnd,
	relations map[entity.ID]entity.SprintTaskRelation,
) (map[entity.ID]*entity.SprintTaskRef, error) {
	parents := make(map[entity.ID]entity.ID)
	for id, rel := range relations {
		if rel.ParentID != nil {
			parents[*rel.ParentID] = visible[id].AreaID
		}
	}
	visible, err := u.sprintVisibleTasks(ctx, s, scope, slices.Collect(maps.Keys(parents)), parents)
	if err != nil {
		return nil, err
	}
	parentRelations, err := u.sprintRelations(ctx, s.OrganizationID, visible, cut.seq)
	if err != nil {
		return nil, err
	}
	out := make(map[entity.ID]*entity.SprintTaskRef)
	grandparents := make(map[entity.ID]entity.ID)
	for id, rel := range parentRelations {
		if rel.Kind == "epic" {
			out[id] = new(sprintTaskRef(visible[id]))
		} else if rel.ParentID != nil {
			grandparents[*rel.ParentID] = visible[id].AreaID
		}
	}
	grandEnds, err := u.sprintVisibleTasks(ctx, s, scope, slices.Collect(maps.Keys(grandparents)), grandparents)
	if err != nil {
		return nil, err
	}
	grandRelations, err := u.sprintRelations(ctx, s.OrganizationID, grandEnds, cut.seq)
	if err != nil {
		return nil, err
	}
	for id, rel := range parentRelations {
		if rel.ParentID != nil && grandRelations[*rel.ParentID].Kind == "epic" {
			out[id] = new(sprintTaskRef(grandEnds[*rel.ParentID]))
		}
	}
	return out, nil
}

func (u *UseCase) sprintRelations(ctx context.Context, org entity.ID, visible map[entity.ID]entity.LinkEnd, seq int64) (map[entity.ID]entity.SprintTaskRelation, error) {
	out := make(map[entity.ID]entity.SprintTaskRelation, len(visible))
	if len(visible) == 0 {
		return out, nil
	}
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		rows, err := u.d.Sprints.SprintTaskRelations(ctx, org, slices.Collect(maps.Keys(visible)), seq)
		for _, row := range rows {
			out[row.ID] = row
		}
		return err
	})
	return out, err
}

func (u *UseCase) sprintVisibleTasks(ctx context.Context, s entity.Subject, scope entity.Scope, ids []entity.ID, areas map[entity.ID]entity.ID) (map[entity.ID]entity.LinkEnd, error) {
	out := make(map[entity.ID]entity.LinkEnd)
	if len(ids) == 0 {
		return out, nil
	}
	ends, err := u.d.Code.CurrentObjects(ctx, s.OrganizationID, ids)
	if err != nil {
		return nil, err
	}
	objects := make([]entity.RestrictedObject, 0, len(ends))
	for _, end := range ends {
		if end.Kind == entity.ObjectTask && areas[end.ID] == end.AreaID && scope.Area(end.AreaID) {
			objects = append(objects, entity.RestrictedObject{ID: end.ID, AreaID: end.AreaID, Kind: end.Kind, NativeID: end.NativeID, NativeNS: end.NativeNS})
		}
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: "listSprints", Objects: objects})
	if err != nil {
		return nil, err
	}
	granted := make(map[entity.ID]bool)
	for _, id := range visible.Objects() {
		granted[id] = true
	}
	for _, end := range ends {
		if end.Kind == entity.ObjectTask && areas[end.ID] == end.AreaID && visible.Area(end.AreaID) && granted[end.ID] {
			out[end.ID] = end
		}
	}
	return out, nil
}
