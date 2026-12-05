package view

import (
	"context"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// RetroSource resolves the cited MR in its project and checks current review source rights.
func (u *UseCase) RetroSource(ctx context.Context, s entity.Subject, scope entity.Scope, project, mr, area entity.ID) (entity.RetroSource, error) {
	const operation = "readRetroReviewEvidence"
	org := s.OrganizationID
	visible, ends, err := u.codeScope(ctx, s, scope, operation, []entity.ID{mr})
	if err != nil {
		return entity.RetroSource{}, err
	}
	end, ok := ends[mr]
	if !ok || end.Kind != entity.ObjectMergeRequest || (!area.IsZero() && end.AreaID != area) {
		return entity.RetroSource{}, entity.ErrNotFound
	}
	areas, err := u.queueAreas(ctx, org, scope, &entity.MRQueueQuery{Project: &project, Area: &end.AreaID}, u.d.Clock.Now())
	if err != nil {
		return entity.RetroSource{}, err
	}
	if !slices.Contains(areas, end.AreaID) {
		return entity.RetroSource{}, entity.ErrNotFound
	}
	visible, limited, err := u.reviewScope(ctx, s, visible, operation, areas)
	if err != nil {
		return entity.RetroSource{}, err
	}
	if !visible.Area(end.AreaID) || (end.Restricted && !slices.Contains(visible.Objects(), mr)) {
		return entity.RetroSource{}, entity.ErrNotFound
	}
	return entity.RetroSource{AreaID: end.AreaID, Scope: visible, Limited: limited}, nil
}

// RetroEvidence verifies a real open review wait, then captures the wait and its provenance.
func (u *UseCase) RetroEvidence(ctx context.Context, org entity.ID, source entity.RetroSource, mr entity.ID, now time.Time) (entity.RetroEvidence, error) {
	seq, err := u.d.Code.ReportKnowledge(ctx, org, nil)
	if err != nil {
		return entity.RetroEvidence{}, err
	}
	rows, err := u.d.ReviewCalculator.MRReviewsAt(ctx, source.Scope, org, source.AreaID, seq, now)
	if err != nil {
		return entity.RetroEvidence{}, err
	}
	for i := range rows {
		row := &rows[i]
		if row.Version.MRID != mr {
			continue
		}
		w := row.Wait
		if row.Version.State != "open" || row.Version.Draft || w == nil ||
			(w.Kind != entity.ReviewNoReviewer && w.Kind != entity.ReviewAwaitingFirst) {
			return entity.RetroEvidence{}, entity.ErrStateConflict
		}
		return entity.RetroEvidence{
			MRID: mr, AreaID: source.AreaID, Title: row.Version.Title, HeadSHA: row.Version.HeadSHA,
			Kind: w.Kind, Since: w.Since, WaitSeconds: w.WaitSeconds, FallbackOpen: w.FallbackOpen,
			ObservedAt: now, EventID: w.EventID,
		}, nil
	}
	return entity.RetroEvidence{}, entity.ErrNotFound
}

func (u *UseCase) RetroCompare(ctx context.Context, org entity.ID, source entity.RetroSource, baseline, followUp entity.RetroPeriod, now time.Time) (entity.RetroComparison, error) {
	seq, err := u.d.Code.ReportKnowledge(ctx, org, nil)
	if err != nil {
		return entity.RetroComparison{}, err
	}
	return u.d.ReviewCalculator.RetroCompare(ctx, source.Scope, org, source.AreaID, seq, baseline, followUp, now)
}

// RetroSprint checks only the metadata selected for the experiment, including the board's ACL.
func (u *UseCase) RetroSprint(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID) (entity.Sprint, error) {
	const operation = "readRetroSprint"
	org := s.OrganizationID
	cut, err := u.taskCut(ctx, org, nil)
	if err != nil {
		return entity.Sprint{}, err
	}
	st, err := u.taskStructure(ctx, org, scope, cut.asOf)
	if err != nil {
		return entity.Sprint{}, err
	}
	areas, err := u.listTrackerAreas(ctx, org, st, entity.TaskViewQuery{Project: &project})
	if err != nil {
		return entity.Sprint{}, err
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: operation, Areas: areas})
	if err != nil {
		return entity.Sprint{}, err
	}
	areas = slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	if len(areas) == 0 {
		return entity.Sprint{}, entity.ErrNotFound
	}
	var sprints []entity.Sprint
	if err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		sprints, err = u.d.Sprints.ReadSprints(ctx, org, areas, cut.seq, entity.SprintQuery{Project: &project, ID: &id})
		return err
	}); err != nil {
		return entity.Sprint{}, err
	}
	if len(sprints) != 1 {
		return entity.Sprint{}, entity.ErrNotFound
	}
	ids, boards := sprintBoards(sprints)
	if len(boards) > 0 {
		visible, err = u.d.SourceRights.Decide(ctx, s, visible, entity.SourceQuery{Operation: operation, Objects: boards})
		if err != nil {
			return entity.Sprint{}, err
		}
		if !slices.Contains(visible.Objects(), ids[id]) {
			return entity.Sprint{}, entity.ErrNotFound
		}
	}
	return sprints[0], nil
}
