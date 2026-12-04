package normalize

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) TaskIDsBySource(ctx context.Context, org, instance entity.ID, namespace string, natives []string, seq int64) (map[string]entity.ID, error) {
	var out map[string]entity.ID
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.TaskIDsBySource(ctx, org, instance, namespace, natives, seq)
		return err
	})
	return out, err
}

// VisibleTaskFacts reads the selected task only, after the caller has checked its current source access.
func (u *UseCase) VisibleTaskFacts(ctx context.Context, scope entity.Scope, org entity.ID, end entity.LinkEnd, seq int64) (entity.AreaFacts, error) {
	out := entity.AreaFacts{AreaID: end.AreaID, InstanceID: end.InstanceID}
	if !scope.Area(end.AreaID) {
		return out, entity.ErrNotFound
	}
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out.Tasks, out.Events, err = u.d.Repo.TaskViewFacts(ctx, org, end.AreaID, end.ID, seq, scope.Objects())
		return err
	})
	return out, err
}

func (u *UseCase) TaskActorKinds(ctx context.Context, org entity.ID, seq int64, events []entity.TaskEvent) (map[entity.ID]entity.PersonKind, error) {
	facts := entity.ReviewFacts{TaskEvents: events, ActorKinds: make(map[entity.ID]entity.PersonKind)}
	err := u.reviewActors(ctx, org, seq, &facts, true)
	return facts.ActorKinds, err
}

// TaskMRFacts reads the linked MR, its history and its revisions at the card's knowledge number.
func (u *UseCase) TaskMRFacts(ctx context.Context, scope entity.Scope, org entity.ID, end entity.LinkEnd, seq int64) (entity.ReviewFacts, error) {
	var out entity.ReviewFacts
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out = entity.ReviewFacts{AreaID: end.AreaID, ActorKinds: map[entity.ID]entity.PersonKind{}}
		areas, ids, allowed := []entity.ID{end.AreaID}, []entity.ID{end.ID}, scope.Objects()
		if !scope.Area(end.AreaID) {
			return entity.ErrNotFound
		}
		out.MRs, err = u.d.Repo.ReadMRVersions(ctx, org, areas, allowed, ids, seq)
		if err != nil {
			return err
		}
		if len(out.MRs) == 0 {
			return entity.ErrNotFound
		}
		out.MREvents, err = u.d.Repo.ReadMREvents(ctx, org, areas, allowed, ids, seq)
		if err != nil {
			return err
		}
		out.MRRevisions, err = u.d.Repo.ReadMRRevisions(ctx, org, areas, allowed, ids, seq)
		return err
	})
	if err != nil {
		return entity.ReviewFacts{}, err
	}
	err = u.reviewActors(ctx, org, seq, &out, false)
	return out, err
}

// TimelineMRFacts supplies visible MR history together with the area source instance.
func (u *UseCase) TimelineMRFacts(ctx context.Context, scope entity.Scope, org, area entity.ID, seq int64) (entity.ReviewFacts, error) {
	out, err := u.MRReviewFactsAt(ctx, scope, org, area, seq)
	if err != nil || len(out.MREvents) == 0 {
		return out, err
	}
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		instances, err := u.d.Repo.AreaInstances(ctx, org, []entity.ID{area})
		out.InstanceID = instances[area]
		return err
	})
	return out, err
}

// TaskImportHistory returns the source area’s most recent continuous, verified archive interval.
func (u *UseCase) TaskImportHistory(ctx context.Context, scope entity.Scope, org, area entity.ID, seq int64, asOf time.Time) (*entity.Period, error) {
	if !scope.Area(area) {
		return nil, entity.ErrNotFound
	}
	var period *entity.Period
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		period, err = u.d.Repo.TaskImportHistory(ctx, org, area, seq, asOf)
		return err
	})
	return period, err
}
