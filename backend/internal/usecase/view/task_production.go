package view

import (
	"context"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_taskProductionUnknown     = "unknown"
	_taskProductionNotObserved = "not_observed"
	_taskProductionConfirmed   = "confirmed"
)

func (r *taskRead) taskProductionDelivery(ctx context.Context, s entity.Subject, task *entity.TaskDetail, facts *entity.TaskObservationFacts) (*entity.TaskProductionDelivery, error) {
	if task.Meaning != "done" || len(facts.Reviews) == 0 {
		return nil, nil
	}
	q := entity.ProjectCITimeQuery{From: r.cut.asOf.AddDate(0, 0, -_deliveryDays), To: r.cut.asOf}
	if task.Version.CreatedSrcAt.After(q.From) && task.Version.CreatedSrcAt.Before(q.To) {
		q.From = task.Version.CreatedSrcAt
	}
	var checked []entity.ID
	for i := range facts.Reviews {
		for j := range facts.Reviews[i].MRs {
			mr := &facts.Reviews[i].MRs[j]
			if mr.State == "merged" && !mr.OpenedAt.After(q.To) {
				checked = append(checked, mr.MRID)
			}
		}
	}
	if len(checked) == 0 {
		return nil, nil
	}
	out := &entity.TaskProductionDelivery{State: _taskProductionUnknown, From: q.From, To: q.To}
	if task.ProjectID == nil {
		return out, nil
	}
	u := r.uc
	project := *task.ProjectID
	mrScope, allowed, err := u.deliveryAction(ctx, s, project, "mr.read")
	if err != nil || !allowed {
		return out, err
	}
	_, accessible, err := u.codeScope(ctx, s, mrScope, _getTask, checked)
	if err != nil || len(accessible) == 0 {
		return out, err
	}
	ciScope, allowed, err := u.deliveryAction(ctx, s, project, "ci.read")
	if err != nil || !allowed {
		return out, err
	}
	services, err := u.productionServices(ctx, r.org, project, q.To)
	if err != nil {
		return nil, err
	}
	areas := make([]entity.ID, 0, len(accessible))
	for _, end := range accessible {
		areas = append(areas, end.AreaID)
	}
	services = slices.DeleteFunc(services, func(service entity.ProductionService) bool {
		return !slices.ContainsFunc(service.Areas, func(area entity.ID) bool { return slices.Contains(areas, area) })
	})
	if len(services) == 0 {
		return out, nil
	}
	sourceAreas := slices.Clone(areas)
	for _, service := range services {
		sourceAreas = append(sourceAreas, service.Areas...)
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, ciScope, entity.SourceQuery{Operation: "getProjectProduction", Areas: sourceAreas})
	if err != nil {
		return nil, err
	}
	var allowedAreas []entity.ID
	bound := make(map[entity.ID][]entity.ID, len(areas))
	foundLimited := false
	for _, service := range services {
		if slices.ContainsFunc(service.Areas, func(area entity.ID) bool { return !visible.Area(area) }) {
			foundLimited = true
			continue
		}
		allowedAreas = append(allowedAreas, service.Areas...)
		for _, area := range service.Areas {
			bound[area] = append(bound[area], service.ID)
		}
	}
	keys, covered := taskProductionKeys(facts.Reviews, accessible, bound, q.To)
	if len(keys) == 0 {
		return out, nil
	}
	err = u.d.Tx.InOrgTx(ctx, r.org, func(ctx context.Context) error {
		var err error
		out.Release, err = u.d.Repo.TaskProductionRelease(ctx, r.org, project, allowedAreas, keys, q)
		return err
	})
	if err != nil {
		return nil, err
	}
	if out.Release != nil {
		out.State = _taskProductionConfirmed
	} else if !facts.TaskMRsUnavailable && !foundLimited && covered == len(checked) {
		out.State = _taskProductionNotObserved
	}
	return out, nil
}

func taskProductionKeys(reviews []entity.ReviewFacts, accessible map[entity.ID]entity.LinkEnd, bound map[entity.ID][]entity.ID, at time.Time) (keys []entity.TaskProductionKey, covered int) {
	for i := range reviews {
		f := &reviews[i]
		for j := range f.MRs {
			mr := &f.MRs[j]
			if end, ok := accessible[mr.MRID]; !ok || end.AreaID != mr.AreaID || mr.State != "merged" || len(bound[mr.AreaID]) == 0 {
				continue
			}
			shas := productionMergeSHAs(mr, f.MREvents, at)
			if len(shas) == 0 {
				continue
			}
			covered++
			for _, service := range bound[mr.AreaID] {
				for _, sha := range shas {
					keys = append(keys, entity.TaskProductionKey{MRID: mr.MRID, AreaID: mr.AreaID, ServiceID: service, SHA: sha, NotBefore: mr.OpenedAt})
				}
			}
		}
	}
	return keys, covered
}

func productionMergeSHAs(mr *entity.MRVersion, events []entity.MREvent, at time.Time) []string {
	if mr.MergedAt == nil || mr.MergedAt.After(at) {
		return nil
	}
	var shas []string
	if sourceSHA.MatchString(mr.HeadSHA) {
		shas = append(shas, mr.HeadSHA)
	}
	for i := range events {
		e := &events[i]
		if e.MRID == mr.MRID && e.Kind == "merged" && e.EventTime.Equal(*mr.MergedAt) &&
			sourceSHA.MatchString(e.HeadSHA) && !slices.Contains(shas, e.HeadSHA) {
			shas = append(shas, e.HeadSHA)
		}
	}
	return shas
}
