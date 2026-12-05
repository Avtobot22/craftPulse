package view

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_taskReadinessOperation = "getTaskReleaseReadiness"
	_demoVersionLimit       = 20
	_demoFeedbackLimit      = 50
)

type taskReviewSources struct {
	cut     taskCut
	task    entity.TaskVersion
	areas   []entity.ID
	changes []entity.TaskReadinessChange
}

// TaskReleaseReadiness reads deployment, test and feedback evidence visible to the reader.
func (u *UseCase) TaskReleaseReadiness(ctx context.Context, s entity.Subject, scope entity.Scope, project, task entity.ID, focus *entity.DemoVersion) (entity.TaskReleaseReadiness, error) {
	out := entity.TaskReleaseReadiness{}
	if focus != nil && !validDemoVersion(*focus) {
		return out, productionError("/revision", "select a service, environment and full revision SHA together")
	}
	sources, err := u.taskReviewSources(ctx, s, scope, project, task)
	if err != nil {
		return out, err
	}
	if len(sources.changes) == 0 {
		if focus != nil {
			return out, entity.ErrNotFound
		}
		return out, nil
	}
	org := s.OrganizationID
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out.DemoVersions, err = u.d.Repo.TaskReadinessDeployments(ctx, org, project, sources.areas, sources.changes, sources.cut.asOf, "demo", nil, _demoVersionLimit)
		if err != nil {
			return err
		}
		out.Demo, err = u.selectedDemo(ctx, org, project, &sources, out.DemoVersions, focus)
		if err != nil {
			return err
		}
		if out.Demo != nil {
			focus = &out.Demo.DemoVersion
			out.Feedback, err = u.d.Repo.TaskDemoFeedback(ctx, org, project, task, *focus, _demoFeedbackLimit+1)
			if err != nil {
				return err
			}
			if len(out.Feedback) > _demoFeedbackLimit {
				out.Feedback = out.Feedback[:_demoFeedbackLimit]
				out.FeedbackHasMore = true
			}
		}
		production, err := u.d.Repo.TaskReadinessDeployments(ctx, org, project, sources.areas, sources.changes, sources.cut.asOf, "production", focus, 1)
		if len(production) > 0 {
			out.Production = &production[0]
		}
		return err
	})
	if err != nil || out.Demo == nil {
		return out, err
	}
	out.CanSubmitFeedback = canSubmitDemoFeedback(s)
	out.Tests, err = u.requirementRuns(ctx, s, entity.TaskSummary{Version: sources.task, ProjectID: &project}, sources.cut, out.Demo)
	return out, err
}

func (u *UseCase) selectedDemo(ctx context.Context, org, project entity.ID, sources *taskReviewSources, recent []entity.TaskReadinessDeployment, focus *entity.DemoVersion) (*entity.TaskReadinessDeployment, error) {
	if focus == nil {
		if len(recent) == 0 {
			return nil, nil
		}
		return &recent[0], nil
	}
	for i := range recent {
		if recent[i].DemoVersion == *focus {
			return &recent[i], nil
		}
	}
	return u.findTaskDemo(ctx, org, project, sources, focus)
}

func (u *UseCase) findTaskDemo(ctx context.Context, org, project entity.ID, sources *taskReviewSources, focus *entity.DemoVersion) (*entity.TaskReadinessDeployment, error) {
	if len(sources.changes) == 0 {
		return nil, entity.ErrNotFound
	}
	matches, err := u.d.Repo.TaskReadinessDeployments(ctx, org, project, sources.areas, sources.changes, sources.cut.asOf, "demo", focus, 1)
	if err != nil {
		return nil, err
	}
	if len(matches) == 0 {
		return nil, entity.ErrNotFound
	}
	return &matches[0], nil
}

// CreateTaskDemoFeedback records feedback after checking the project, task and deployed revision.
func (u *UseCase) CreateTaskDemoFeedback(ctx context.Context, s entity.Subject, scope entity.Scope, project, task, idempotencyKey entity.ID, feedback entity.TaskDemoFeedback) (entity.TaskDemoFeedback, error) {
	if !canSubmitDemoFeedback(s) {
		return entity.TaskDemoFeedback{}, entity.ErrForbidden
	}
	feedback.Body = strings.TrimSpace(feedback.Body)
	if feedback.Body == "" || utf8.RuneCountInString(feedback.Body) > 2000 || strings.ContainsRune(feedback.Body, '\x00') {
		return entity.TaskDemoFeedback{}, productionError("/body", "supply 1 to 2000 characters of feedback")
	}
	if !validDemoVersion(feedback.DemoVersion) {
		return entity.TaskDemoFeedback{}, productionError("/revision", "select a service, environment and full revision SHA together")
	}
	if idempotencyKey.IsZero() {
		return entity.TaskDemoFeedback{}, productionError("/idempotency_key", "supply a unique request key")
	}
	sources, err := u.taskReviewSources(ctx, s, scope, project, task)
	if err != nil {
		return entity.TaskDemoFeedback{}, err
	}
	feedback.ID, err = u.d.NewID()
	if err != nil {
		return entity.TaskDemoFeedback{}, err
	}
	feedback.AuthorID, feedback.CreatedAt = s.UserID, sources.cut.asOf
	var saved entity.TaskDemoFeedback
	org := s.OrganizationID
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		if _, err := u.findTaskDemo(ctx, org, project, &sources, &feedback.DemoVersion); err != nil {
			return err
		}
		var err error
		saved, err = u.d.Repo.InsertTaskDemoFeedback(ctx, org, project, task, idempotencyKey, feedback)
		return err
	})
	return saved, err
}

func validDemoVersion(v entity.DemoVersion) bool {
	return !v.ServiceID.IsZero() && productionKey.MatchString(v.Environment) && sourceSHA.MatchString(v.Revision)
}

func canSubmitDemoFeedback(s entity.Subject) bool {
	return !s.UserID.IsZero() && !s.SessionID.IsZero() && s.APIKeyID.IsZero() && s.UploadTokenID.IsZero()
}

func (u *UseCase) taskReviewSources(ctx context.Context, s entity.Subject, scope entity.Scope, project, task entity.ID) (taskReviewSources, error) {
	out := taskReviewSources{}
	if project.IsZero() || !slices.Contains(scope.Projects(), project) {
		return out, entity.ErrNotFound
	}
	org := s.OrganizationID
	var err error
	out.cut, err = u.taskCut(ctx, org, nil)
	if err != nil {
		return out, err
	}
	sourceScope, ends, err := u.codeScope(ctx, s, scope, _taskReadinessOperation, []entity.ID{task})
	if err != nil {
		return out, err
	}
	end := ends[task]
	if end.Kind != entity.ObjectTask {
		return out, entity.ErrNotFound
	}
	structure, err := u.taskStructure(ctx, org, scope, out.cut.asOf)
	if err != nil {
		return out, err
	}
	if !slices.Contains(structure.projects[end.AreaID], project) {
		return out, entity.ErrNotFound
	}
	facts, err := u.d.Tasks.Facts.VisibleTaskFacts(ctx, sourceScope, org, end, out.cut.seq)
	if err != nil {
		return out, err
	}
	if len(facts.Tasks) == 0 {
		return out, entity.ErrNotFound
	}
	out.task = facts.Tasks[0]
	err = u.taskReviewDeliverySources(ctx, s, project, &out)
	return out, err
}

func (u *UseCase) taskReviewDeliverySources(ctx context.Context, s entity.Subject, project entity.ID, out *taskReviewSources) error {
	org := s.OrganizationID
	mrScope, canReadMR, err := u.deliveryAction(ctx, s, project, "mr.read")
	if err != nil || !canReadMR {
		return err
	}
	links, err := u.taskMRs(ctx, s, mrScope, _taskReadinessOperation, []entity.ID{out.task.TaskID}, out.cut.seq, true)
	if err != nil || len(links.confirmed) == 0 {
		return err
	}
	ciScope, canReadCI, err := u.deliveryAction(ctx, s, project, "ci.read")
	if err != nil || !canReadCI {
		return err
	}
	services, err := u.productionServices(ctx, org, project, out.cut.asOf)
	if err != nil || len(services) == 0 {
		return err
	}
	mrAreas := make(map[entity.ID]bool, len(links.confirmed))
	for _, id := range links.confirmed {
		mrAreas[links.ends[id].AreaID] = true
	}
	var areas []entity.ID
	for _, service := range services {
		if slices.ContainsFunc(service.Areas, func(area entity.ID) bool { return mrAreas[area] }) {
			areas = append(areas, service.Areas...)
		}
	}
	if len(areas) == 0 {
		return nil
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, ciScope, entity.SourceQuery{Operation: _taskReadinessOperation, Areas: areas})
	if err != nil {
		return err
	}
	bound := make(map[entity.ID][]entity.ID, len(mrAreas))
	for _, service := range services {
		if !slices.ContainsFunc(service.Areas, func(area entity.ID) bool { return mrAreas[area] }) ||
			slices.ContainsFunc(service.Areas, func(area entity.ID) bool { return !visible.Area(area) }) {
			continue
		}
		out.areas = append(out.areas, service.Areas...)
		for _, area := range service.Areas {
			bound[area] = append(bound[area], service.ID)
		}
	}
	for _, id := range links.confirmed {
		end := links.ends[id]
		if len(bound[end.AreaID]) == 0 {
			continue
		}
		facts, err := u.d.Tasks.Facts.TaskMRFacts(ctx, links.scope, org, end, out.cut.seq)
		if errors.Is(err, entity.ErrNotFound) {
			continue
		}
		if err != nil {
			return err
		}
		if len(facts.MRs) > 0 {
			out.changes = append(out.changes, readinessChanges(&facts, bound[end.AreaID], out.cut.asOf)...)
		}
	}
	return nil
}

func readinessChanges(facts *entity.ReviewFacts, services []entity.ID, at time.Time) []entity.TaskReadinessChange {
	mr := &facts.MRs[0]
	shas := make(map[string]time.Time)
	for i := range facts.MRRevisions {
		revision := &facts.MRRevisions[i]
		if revision.MRID == mr.MRID && sourceSHA.MatchString(revision.HeadSHA) && !revision.CreatedAt.After(at) {
			since := revision.CreatedAt
			if since.IsZero() || since.Before(mr.OpenedAt) {
				since = mr.OpenedAt
			}
			if prior, ok := shas[revision.HeadSHA]; !ok || since.Before(prior) {
				shas[revision.HeadSHA] = since
			}
		}
	}
	if _, ok := shas[mr.HeadSHA]; !ok && sourceSHA.MatchString(mr.HeadSHA) {
		shas[mr.HeadSHA] = mr.OpenedAt
	}
	var merged []string
	if mr.State == "merged" {
		merged = productionMergeSHAs(mr, facts.MREvents, at)
		for _, sha := range merged {
			if _, ok := shas[sha]; !ok {
				shas[sha] = *mr.MergedAt
			}
		}
	}
	out := make([]entity.TaskReadinessChange, 0, len(shas)*len(services))
	for sha, since := range shas {
		var productionFrom *time.Time
		if slices.Contains(merged, sha) {
			productionFrom = mr.MergedAt
		}
		for _, service := range services {
			out = append(out, entity.TaskReadinessChange{MRID: mr.MRID, AreaID: mr.AreaID, ServiceID: service, SHA: sha, DemoFrom: since, ProductionFrom: productionFrom})
		}
	}
	return out
}
