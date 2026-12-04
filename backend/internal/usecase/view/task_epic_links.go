package view

import (
	"cmp"
	"context"
	"errors"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *taskRead) epicMergeRequests(ctx context.Context, s entity.Subject, epic *entity.TaskEpic) error {
	if len(epic.Members) == 0 {
		return nil
	}
	u := r.uc
	scope, err := u.d.Access.Authorize(ctx, s, entity.AccessRequest{Operation: _getTask, Action: "mr.read", Optional: true})
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	tasks := make([]entity.ID, len(epic.Members))
	members := make(map[entity.ID]*entity.TaskEpicMember, len(epic.Members))
	for i := range epic.Members {
		member := &epic.Members[i]
		tasks[i] = member.Task.ID
		members[member.Task.ID] = member
	}
	links, err := u.taskMRs(ctx, s, scope, _getTask, tasks, r.cut.seq, true)
	if err != nil || len(links.confirmed) == 0 {
		epic.AccessLimited = epic.AccessLimited || links.hidden
		return err
	}
	versions, err := u.d.Code.MRVersionsAt(ctx, links.scope, r.org, links.confirmed, r.cut.seq)
	if err != nil {
		return err
	}
	refs := make(map[entity.ID]entity.TaskDeliveryMR, len(versions))
	for i := range versions {
		version := &versions[i]
		ref, err := r.taskMRRef(ctx, links.scope, links.ends[version.MRID], version)
		if err != nil {
			return err
		}
		refs[version.MRID] = entity.TaskDeliveryMR{Object: ref, HeadSHA: version.HeadSHA}
	}
	seen := make(map[[2]entity.ID]bool)
	for i := range links.edges {
		link := &links.edges[i]
		key := [2]entity.ID{link.From, link.To}
		if ref, found := refs[link.To]; found && !seen[key] {
			seen[key] = true
			member := members[link.From]
			member.MergeRequests = append(member.MergeRequests, ref)
		}
	}
	for i := range epic.Members {
		slices.SortFunc(epic.Members[i].MergeRequests, func(a, b entity.TaskDeliveryMR) int {
			return cmp.Compare(a.Object.ID.String(), b.Object.ID.String())
		})
	}
	epic.AccessLimited = epic.AccessLimited || links.hidden
	return nil
}
