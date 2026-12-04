package view

import (
	"cmp"
	"context"
	"maps"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const _epicCompletedMonths = 12

func (r *taskRead) epicDetail(ctx context.Context, s entity.Subject, scope entity.Scope, root entity.LinkEnd, task *entity.TaskVersion) (*entity.TaskEpic, error) {
	facts := r.uc.d.Tasks.Facts
	direct, err := facts.TaskHierarchyChildren(ctx, r.org, []entity.ID{root.ID}, r.cut.seq, r.cut.asOf)
	if err != nil {
		return nil, err
	}
	explicit := r.isEpic(task)
	if !explicit && len(direct) == 0 {
		return nil, nil
	}
	year, month, _ := r.cut.asOf.UTC().Date()
	from := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC).AddDate(0, -_epicCompletedMonths, 0)
	candidates := append([]entity.ID(nil), direct...)
	if explicit {
		history, err := facts.TaskHierarchyHistory(ctx, r.org, root, r.cut.seq, from, r.cut.asOf)
		if err != nil {
			return nil, err
		}
		candidates = append(candidates, history...)
	}
	allowed, ends, hidden, err := r.epicObjectScope(ctx, s, scope, root, candidates)
	if err != nil {
		return nil, err
	}
	parents := slices.DeleteFunc(slices.Clone(direct), func(id entity.ID) bool { return ends[id].ID.IsZero() })
	if !explicit && len(parents) == 0 {
		return nil, nil
	}
	children, err := facts.TaskHierarchyChildren(ctx, r.org, parents, r.cut.seq, r.cut.asOf)
	if err != nil {
		return nil, err
	}
	children = slices.DeleteFunc(children, func(id entity.ID) bool { return id == root.ID || !ends[id].ID.IsZero() })
	allowed, subEnds, subHidden, err := r.epicObjectScope(ctx, s, allowed, root, children)
	if err != nil {
		return nil, err
	}
	out := &entity.TaskEpic{Kind: "decomposition", AsOf: r.cut.asOf, AccessLimited: hidden || subHidden}
	if explicit {
		out.Kind = "epic"
	}
	flowIDs := slices.Collect(maps.Keys(ends))
	maps.Copy(ends, subEnds)
	rows, err := facts.TaskHierarchyFacts(ctx, allowed, r.org, slices.Collect(maps.Keys(ends)), r.cut.seq, r.cut.asOf)
	if err != nil {
		return nil, err
	}
	out.AccessLimited = out.AccessLimited || len(rows.Tasks) != len(ends)
	if err := r.projectEpicFacts(ctx, allowed, root, flowIDs, ends, &rows, from, out); err != nil {
		return nil, err
	}
	if !explicit && len(out.Members) == 0 {
		return nil, nil
	}
	return out, r.epicMergeRequests(ctx, s, out)
}

// Epic descendants require a current object check, including issues without a stored security level.
func (r *taskRead) epicObjectScope(ctx context.Context, s entity.Subject, scope entity.Scope, root entity.LinkEnd, ids []entity.ID) (
	narrowed entity.Scope, accepted map[entity.ID]entity.LinkEnd, limited bool, err error,
) {
	visible := map[entity.ID]entity.LinkEnd{}
	if len(ids) == 0 {
		return scope, visible, false, nil
	}
	wanted := make(map[entity.ID]bool, len(ids))
	for _, id := range ids {
		if id != root.ID {
			wanted[id] = true
		}
	}
	ends, err := r.uc.d.Code.CurrentObjects(ctx, r.org, slices.Collect(maps.Keys(wanted)))
	if err != nil {
		return entity.Scope{}, nil, false, err
	}
	objects := make([]entity.RestrictedObject, 0, len(ends))
	for i := range ends {
		end := &ends[i]
		if end.Kind == entity.ObjectTask && end.InstanceID == root.InstanceID && end.NativeNS == root.NativeNS {
			objects = append(objects, entity.RestrictedObject{ID: end.ID, AreaID: end.AreaID, Kind: end.Kind, NativeNS: end.NativeNS, NativeID: end.NativeID})
		}
	}
	if len(objects) == 0 {
		return scope, visible, len(wanted) > 0, nil
	}
	allowed, err := r.uc.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: _getTask, Objects: objects})
	if err != nil {
		return entity.Scope{}, nil, false, err
	}
	granted := make(map[entity.ID]bool)
	for _, id := range allowed.Objects() {
		granted[id] = true
	}
	for i := range ends {
		end := &ends[i]
		if granted[end.ID] && allowed.Area(end.AreaID) && end.Kind == entity.ObjectTask && end.InstanceID == root.InstanceID && end.NativeNS == root.NativeNS {
			visible[end.ID] = *end
		}
	}
	return allowed, visible, len(visible) != len(wanted), nil
}

func sortEpicMembers(members []entity.TaskEpicMember) {
	slices.SortFunc(members, func(a, b entity.TaskEpicMember) int {
		return cmp.Or(cmp.Compare(a.Relation, b.Relation), cmp.Compare(taskRefKey(a.Task.DisplayKey), taskRefKey(b.Task.DisplayKey)),
			cmp.Compare(a.Task.ID.String(), b.Task.ID.String()))
	})
}

func taskRefKey(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
