package view

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_deliveryDays  = 90
	_deliveryScan  = 200
	_deliveryLimit = 12
)

type deliveryProof struct {
	mergedAt *time.Time
	mr       entity.TaskDeliveryMR
	updated  time.Time
	ci       *entity.TaskDeliveryPipeline
	ciAt     time.Time
	ciState  entity.DeliveryLinkState
}

func (r *taskRead) deliveryPaths(ctx context.Context, s entity.Subject, project entity.ID, tasksLimited bool, tasks []entity.TaskSummary) (*entity.TaskDeliveryPaths, error) {
	out := &entity.TaskDeliveryPaths{
		From: r.cut.asOf.AddDate(0, 0, -_deliveryDays), AsOf: r.cut.asOf, SampleLimit: _deliveryLimit, AccessLimited: tasksLimited,
	}
	recent := make([]*entity.TaskSummary, 0, min(len(tasks), _deliveryScan))
	for i := range tasks {
		if !tasks[i].Version.CreatedSrcAt.Before(out.From) {
			recent = append(recent, &tasks[i])
		}
	}
	slices.SortFunc(recent, func(a, b *entity.TaskSummary) int {
		return cmp.Or(b.Version.CreatedSrcAt.Compare(a.Version.CreatedSrcAt), cmp.Compare(a.Version.TaskID.String(), b.Version.TaskID.String()))
	})
	out.ScanLimited = len(recent) > _deliveryScan
	recent = recent[:min(len(recent), _deliveryScan)]
	if len(recent) == 0 {
		return out, nil
	}
	ids := make([]entity.ID, len(recent))
	for i := range recent {
		ids[i] = recent[i].Version.TaskID
	}
	paths, candidates, hidden, err := r.loadDeliveryProofs(ctx, s, project, ids)
	if err != nil {
		return nil, err
	}
	out.AccessLimited = out.AccessLimited || hidden
	links := make(map[entity.ID][]entity.ID, len(candidates))
	for i := range candidates {
		edge := &candidates[i]
		links[edge.From] = append(links[edge.From], edge.To)
	}
	linked := map[entity.ID][]entity.ObjectRef{}
	var complete, gaps []entity.TaskDeliveryRow
	for _, task := range recent {
		row := entity.TaskDeliveryRow{
			Task:     entity.ObjectRef{ID: task.Version.TaskID, Kind: entity.ObjectTask, DisplayKey: taskKey(task.Version.TaskKey), Title: taskKey(task.Version.Title), SourceURL: task.SourceURL},
			Provider: task.Provider, MRState: entity.DeliveryNotConfirmed, CIState: entity.DeliveryNotConfirmed,
		}
		for id := range uniqueDeliveryIDs(links[task.Version.TaskID]) {
			if proof := paths[id]; proof != nil && proof.mergedAt != nil && !proof.mergedAt.Before(out.From) && !proof.mergedAt.After(out.AsOf) {
				linked[id] = append(linked[id], row.Task)
			}
		}
		for _, id := range links[task.Version.TaskID] {
			proof := paths[id]
			if proof == nil {
				row.MRState, row.CIState = entity.DeliveryUnavailable, entity.DeliveryUnavailable
				continue
			}
			row.MR, row.MRState, row.CIState, row.Pipeline = &proof.mr, entity.DeliveryConfirmed, proof.ciState, proof.ci
			break
		}
		if row.MR == nil && paths == nil && hidden {
			row.MRState, row.CIState = entity.DeliveryUnavailable, entity.DeliveryUnavailable
		}
		if row.Pipeline != nil {
			complete = append(complete, row)
		} else {
			gaps = append(gaps, row)
		}
	}
	reserved := min(len(gaps), 2)
	out.Rows = append(out.Rows, complete[:min(len(complete), _deliveryLimit-reserved)]...)
	out.Rows = append(out.Rows, gaps[:min(len(gaps), _deliveryLimit-len(out.Rows))]...)
	if len(linked) > 0 && r.uc.d.Summaries != nil {
		ids := make([]entity.ID, 0, len(linked))
		for id := range linked {
			ids = append(ids, id)
		}
		var points []entity.TaskDebtPoint
		err := r.uc.d.Tx.InOrgTx(ctx, r.org, func(ctx context.Context) error {
			var err error
			points, err = r.uc.d.Summaries.TaskDebt(ctx, r.org, project, ids, r.cut.seq, out.AsOf)
			return err
		})
		if err != nil {
			return nil, err
		}
		for i := range points {
			point := &points[i]
			proof := paths[point.MRID]
			if proof == nil || proof.mr.HeadSHA != point.HeadSHA || proof.mergedAt == nil {
				continue
			}
			point.Tasks = linked[point.MRID]
			point.MergedAt = *proof.mergedAt
			out.DebtHistory = append(out.DebtHistory, *point)
		}
		out.DebtUnavailable = len(ids) - len(out.DebtHistory)
		slices.SortFunc(out.DebtHistory, func(a, b entity.TaskDebtPoint) int {
			return cmp.Or(a.MergedAt.Compare(b.MergedAt), cmp.Compare(a.MRID.String(), b.MRID.String()))
		})
	}
	return out, nil
}

func (r *taskRead) loadDeliveryProofs(ctx context.Context, s entity.Subject, project entity.ID, tasks []entity.ID) (paths map[entity.ID]*deliveryProof, edges []entity.LinkEdge, hidden bool, err error) {
	u := r.uc
	mrScope, allowed, err := u.deliveryAction(ctx, s, project, "mr.read")
	if !allowed || err != nil {
		return nil, nil, !allowed, err
	}
	refs, err := u.taskMRs(ctx, s, mrScope, _listTasks, tasks, r.cut.seq, true)
	proofs := make(map[entity.ID]*deliveryProof)
	if err != nil || len(refs.confirmed) == 0 {
		return proofs, refs.edges, refs.hidden, err
	}
	versions, err := u.d.Code.MRVersionsAt(ctx, refs.scope, r.org, refs.confirmed, r.cut.seq)
	if err != nil {
		return nil, nil, false, err
	}
	mrs := make([]entity.ID, 0, len(versions))
	for i := range versions {
		version := &versions[i]
		object, err := r.taskMRRef(ctx, refs.scope, refs.ends[version.MRID], version)
		if err != nil {
			return nil, nil, false, err
		}
		at := version.OpenedAt
		if version.SourceUpdatedAt != nil {
			at = *version.SourceUpdatedAt
		}
		proofs[version.MRID] = &deliveryProof{mr: entity.TaskDeliveryMR{Object: object, HeadSHA: version.HeadSHA}, updated: at, ciState: entity.DeliveryNotConfirmed}
		if version.State == "merged" {
			proofs[version.MRID].mergedAt = version.MergedAt
		}
		mrs = append(mrs, version.MRID)
	}
	ciHidden, err := r.loadDeliveryRuns(ctx, s, project, mrs, proofs)
	slices.SortStableFunc(refs.edges, func(a, b entity.LinkEdge) int {
		return compareDeliveryProof(b.To, a.To, proofs)
	})
	return proofs, refs.edges, refs.hidden || len(mrs) != len(uniqueDeliveryIDs(refs.confirmed)) || ciHidden, err
}

func compareDeliveryProof(aID, bID entity.ID, proofs map[entity.ID]*deliveryProof) int {
	a, b := proofs[aID], proofs[bID]
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return -1
	case b == nil:
		return 1
	}
	if (a.ci != nil) != (b.ci != nil) {
		if a.ci != nil {
			return 1
		}
		return -1
	}
	return cmp.Or(a.updated.Compare(b.updated), cmp.Compare(aID.String(), bID.String()))
}

func (r *taskRead) loadDeliveryRuns(ctx context.Context, s entity.Subject, project entity.ID, mrs []entity.ID, proofs map[entity.ID]*deliveryProof) (bool, error) {
	if len(mrs) == 0 {
		return false, nil
	}
	u := r.uc
	ciScope, allowed, err := u.deliveryAction(ctx, s, project, "ci.read")
	if err != nil {
		return false, err
	}
	if !allowed {
		for _, proof := range proofs {
			proof.ciState = entity.DeliveryUnavailable
		}
		return true, nil
	}
	edges, err := u.d.CodeLinks.MREdgesAt(ctx, r.org, mrs, r.cut.seq)
	if err != nil {
		return false, err
	}
	edges = pipelineEdges(edges, mrs)
	if len(edges) == 0 {
		return false, nil
	}
	scope, ends, err := u.taskRunEnds(ctx, s, ciScope, _listTasks, edges)
	if err != nil {
		return false, err
	}
	var ids []entity.ID
	for id, end := range ends {
		if end.Kind == entity.ObjectCIRun {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return applyDeliveryRuns(edges, ends, nil, proofs), nil
	}
	runs, err := u.d.Code.CIRunVersionsAt(ctx, scope, r.org, ids, r.cut.seq)
	if err != nil {
		return false, err
	}
	return applyDeliveryRuns(edges, ends, runs, proofs), nil
}

func applyDeliveryRuns(edges []entity.LinkEdge, ends map[entity.ID]entity.LinkEnd, runs []entity.CIRunVersion, proofs map[entity.ID]*deliveryProof) bool {
	byID := make(map[entity.ID]*entity.CIRunVersion, len(runs))
	for i := range runs {
		byID[runs[i].RunID] = &runs[i]
	}
	hidden := false
	for i := range edges {
		edge := &edges[i]
		proof := proofs[edge.From]
		run, ok := byID[edge.To]
		if !ok {
			hidden = true
			if proof.ci == nil {
				proof.ciState = entity.DeliveryUnavailable
			}
			continue
		}
		if run.SHA == "" || run.SHA != proof.mr.HeadSHA {
			continue
		}
		at := run.ObservedAt
		if run.StartedAt != nil {
			at = *run.StartedAt
		}
		if proof.ci != nil && cmp.Or(at.Compare(proof.ciAt), cmp.Compare(run.RunID.String(), proof.ci.Object.ID.String())) <= 0 {
			continue
		}
		ref := entity.ObjectRef{ID: run.RunID, Kind: entity.ObjectCIRun}
		if native := ends[run.RunID].NativeID; native != "" {
			ref.DisplayKey = new("#" + native)
		}
		proof.ci, proof.ciAt, proof.ciState = &entity.TaskDeliveryPipeline{Object: ref, Outcome: cmp.Or(run.Outcome, entity.CIUnknown)}, at, entity.DeliveryConfirmed
	}
	return hidden
}

func (u *UseCase) deliveryAction(ctx context.Context, s entity.Subject, project entity.ID, action string) (entity.Scope, bool, error) {
	scope, err := u.d.Access.Authorize(ctx, s, entity.AccessRequest{Operation: _listTasks, Action: action, Area: entity.AreaRef{Kind: entity.AreaProject, ID: project}, Optional: true})
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return scope, false, nil
	}
	return scope, err == nil, err
}

func uniqueDeliveryIDs(ids []entity.ID) map[entity.ID]struct{} {
	out := make(map[entity.ID]struct{}, len(ids))
	for _, id := range ids {
		out[id] = struct{}{}
	}
	return out
}
