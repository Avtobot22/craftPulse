package view

import (
	"bytes"
	"context"
	"errors"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type CodeFacts interface {
	TestHistoryAreas(context.Context, entity.ID, []entity.ID, entity.TestHistoryQuery, time.Time) ([]entity.ID, error)
	TestHistoryRestrictions(context.Context, entity.ID, []entity.ID) ([]entity.RestrictedObject, error)
	MonthlyTestHistory(context.Context, entity.ID, []entity.ID, []entity.ID, entity.TestHistoryQuery, time.Time) (entity.TestHistory, error)
	RequirementRunIDsForTask(context.Context, entity.ID, entity.ID, entity.TaskVersion, time.Time, int64, string) ([]entity.ID, error)
	MRAt(context.Context, entity.Scope, entity.ID, entity.ID, int64) (entity.MRVersion, error)
	MRVersionsAt(context.Context, entity.Scope, entity.ID, []entity.ID, int64) ([]entity.MRVersion, error)
	CIRunVersionsAt(context.Context, entity.Scope, entity.ID, []entity.ID, int64) ([]entity.CIRunVersion, error)
	AllRepositoryAreas(context.Context, entity.ID) ([]entity.ID, error)
	RepositoryAreas(context.Context, entity.ID, []entity.ID) ([]entity.ID, error)
	RestrictedObjects(context.Context, entity.Scope, entity.ID, []entity.ID) ([]entity.RestrictedObject, error)
	ReportKnowledge(context.Context, entity.ID, *int64) (int64, error)
	PipelineTestExecutions(context.Context, entity.ID, entity.ReportScope, entity.TestExecutionQuery) (entity.TestExecutionList, error)
	CurrentObjects(context.Context, entity.ID, []entity.ID) ([]entity.LinkEnd, error)
	Repository(context.Context, entity.Scope, entity.ID, entity.ID) (entity.RepositoryVersion, error)
	RunAt(context.Context, entity.Scope, entity.ID, entity.ID, int64) (entity.CIRun, error)
	CIAreas(context.Context, entity.ID, []entity.ID) ([]entity.ID, error)
	RestrictedProjectCIAttempts(context.Context, entity.Scope, entity.ID, []entity.ID, entity.ProjectCITimeQuery) ([]entity.RestrictedObject, error)
	ProjectCIDiagnosticFacts(context.Context, entity.Scope, entity.ID, []entity.ID, entity.ProjectCITimeQuery) ([]entity.ProjectCIRunFacts, error)
	ProjectCIJobTime(context.Context, entity.Scope, entity.ID, []entity.ID, entity.ProjectCITimeQuery) (entity.ProjectCITime, error)
	GitLabCISources(context.Context, entity.Scope, entity.ID, []entity.ID) ([]entity.GitLabCISource, error)
}

type SourceRights interface {
	Decide(context.Context, entity.Subject, entity.Scope, entity.SourceQuery) (entity.Scope, error)
}

type CodeLinks interface {
	MREdgesAt(context.Context, entity.ID, []entity.ID, int64) ([]entity.LinkEdge, error)
	TaskMREdgesAt(context.Context, entity.ID, []entity.ID, int64) ([]entity.LinkEdge, error)
}

type RunCalculator interface {
	CalculateProductionReport([]entity.ProductionObservation, map[entity.ID]entity.ProductionService, entity.ProjectCITimeQuery) entity.ProductionReport
	SummarizeRun(entity.CIRun) entity.RunSummary
	CalculateProjectCIDiagnostics([]entity.ProjectCIRunFacts, entity.ProjectCITimeQuery) entity.ProjectCIDiagnostics
	TestCoverageAt(context.Context, entity.ID, entity.ReportScope) (entity.TestCoverageRevision, error)
}

// codeScope resolves only the authorization metadata before consulting the source. Facts are read afterwards.
func (u *UseCase) codeScope(ctx context.Context, s entity.Subject, scope entity.Scope, op string, ids []entity.ID) (entity.Scope, map[entity.ID]entity.LinkEnd, error) {
	ends, err := u.d.Code.CurrentObjects(ctx, s.OrganizationID, ids)
	if err != nil {
		return entity.Scope{}, nil, err
	}
	var areas []entity.ID
	var objects []entity.RestrictedObject
	for _, end := range ends {
		areas = append(areas, end.AreaID)
		if end.Restricted {
			objects = append(objects, entity.RestrictedObject{ID: end.ID, AreaID: end.AreaID, Kind: end.Kind, NativeNS: end.NativeNS, NativeID: end.NativeID})
		}
	}
	scope, err = u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: op, Areas: areas})
	if err != nil {
		return entity.Scope{}, nil, err
	}
	if len(objects) > 0 {
		scope, err = u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: op, Objects: objects})
		if err != nil {
			return entity.Scope{}, nil, err
		}
	}
	visible := make(map[entity.ID]entity.LinkEnd, len(ends))
	for _, end := range ends {
		if scope.Area(end.AreaID) && (!end.Restricted || slices.Contains(scope.Objects(), end.ID)) {
			visible[end.ID] = end
		}
	}
	return scope, visible, nil
}

func (u *UseCase) MergeRequest(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID) (entity.MRDetail, error) {
	scope, ends, err := u.codeScope(ctx, s, scope, "getMergeRequest", []entity.ID{id})
	if err != nil {
		return entity.MRDetail{}, err
	}
	end, ok := ends[id]
	if !ok || end.Kind != entity.ObjectMergeRequest {
		return entity.MRDetail{}, entity.ErrNotFound
	}
	asOf := u.d.Clock.Now()
	seq, err := u.d.Code.ReportKnowledge(ctx, s.OrganizationID, nil)
	if err != nil {
		return entity.MRDetail{}, err
	}
	v, err := u.d.Code.MRAt(ctx, scope, s.OrganizationID, id, seq)
	if err != nil {
		return entity.MRDetail{}, err
	}
	if !scope.Area(v.AreaID) {
		return entity.MRDetail{}, entity.ErrNotFound
	}
	repository, err := u.d.Code.Repository(ctx, scope, s.OrganizationID, v.AreaID)
	if err != nil && !errors.Is(err, entity.ErrNotFound) {
		return entity.MRDetail{}, err
	}
	out := entity.MRDetail{Version: v, Repository: repository, AuthorKind: entity.PersonUnknown, Links: []entity.LinkResult{}}
	if v.AuthorAccountID != nil {
		names, err := u.reviewAuthorNames(ctx, s.OrganizationID, []entity.ID{*v.AuthorAccountID})
		if err != nil {
			return entity.MRDetail{}, err
		}
		out.AuthorName = names[*v.AuthorAccountID]
	}
	if repository.WebURL != "" && v.IID != nil {
		instance, err := u.d.Instances.Instance(ctx, s.OrganizationID, end.InstanceID)
		if err != nil {
			return entity.MRDetail{}, err
		}
		out.SourceURL = mergeRequestURL(repository.WebURL, instance.Provider, *v.IID)
	}
	if out.SourceURL == nil {
		out.ImportReceiptID, err = u.importReceipt(ctx, s, v.Record)
		if err != nil {
			return entity.MRDetail{}, err
		}
	}
	reviewScope, _, err := u.reviewScope(ctx, s, scope, "getMergeRequest", []entity.ID{v.AreaID})
	if err != nil {
		return entity.MRDetail{}, err
	}
	reviews, err := u.d.ReviewCalculator.MRReviewsAt(ctx, reviewScope, s.OrganizationID, v.AreaID, seq, asOf)
	if err != nil {
		return entity.MRDetail{}, err
	}
	for i := range reviews {
		if reviews[i].Version.MRID == v.MRID {
			out.ReviewWait, out.AuthorKind = reviews[i].Wait, reviews[i].AuthorKind
			break
		}
	}
	edges, err := u.d.CodeLinks.TaskMREdgesAt(ctx, s.OrganizationID, []entity.ID{id}, math.MaxInt64)
	if err != nil {
		return entity.MRDetail{}, err
	}
	var tasks []entity.ID
	for i := range edges {
		edge := &edges[i]
		if edge.Type == entity.LinkTaskMR && edge.To == id && edge.Status != entity.LinkRejected {
			tasks = append(tasks, edge.From)
		}
	}
	if len(tasks) > 0 {
		_, visible, err := u.codeScope(ctx, s, scope, "getMergeRequest", tasks)
		if err != nil {
			return entity.MRDetail{}, err
		}
		for i := range edges {
			edge := &edges[i]
			if edge.Type != entity.LinkTaskMR || edge.To != id || edge.Status == entity.LinkRejected {
				continue
			}
			end, ok := visible[edge.From]
			if !ok || end.Kind != entity.ObjectTask {
				out.Notes = []entity.AccessNote{{Code: entity.NoteRestricted}}
				continue
			}
			out.Links = append(out.Links, entity.LinkResult{Edge: *edge, To: end})
		}
	}
	if v.IID == nil || v.State == "open" && !v.Draft {
		pipelines, check, err := u.mrRunEvidence(ctx, s, &v, seq)
		if err != nil {
			return entity.MRDetail{}, err
		}
		if v.IID == nil {
			out.Links = append(out.Links, pipelines...)
		}
		out.RequiredCheck = check
	}
	return out, nil
}

func (u *UseCase) mrRunEvidence(ctx context.Context, s entity.Subject, mr *entity.MRVersion, seq int64) ([]entity.LinkResult, *entity.MRRequiredCheck, error) {
	const op = "getPipeline"
	scope, err := u.d.Access.Authorize(ctx, s, entity.AccessRequest{Operation: op, Action: "ci.read", Optional: true})
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	mrs := []entity.ID{mr.MRID}
	edges, err := u.d.CodeLinks.MREdgesAt(ctx, s.OrganizationID, mrs, seq)
	if err != nil {
		return nil, nil, err
	}
	edges = pipelineEdges(edges, mrs)
	if len(edges) == 0 {
		return nil, nil, nil
	}
	scope, ends, err := u.taskRunEnds(ctx, s, scope, op, edges)
	if err != nil {
		return nil, nil, err
	}
	var ids []entity.ID
	for id, end := range ends {
		if end.Kind == entity.ObjectCIRun {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil, nil
	}
	runs, err := u.d.Code.CIRunVersionsAt(ctx, scope, s.OrganizationID, ids, seq)
	if err != nil {
		return nil, nil, err
	}
	exact := make(map[entity.ID]bool, len(runs))
	var latest *entity.CIRunVersion
	for i := range runs {
		run := &runs[i]
		if run.SHA == mr.HeadSHA && run.AreaID == mr.AreaID {
			exact[run.RunID] = true
			if latest == nil || runForReviewAfter(run, latest) {
				latest = run
			}
		}
	}
	var links []entity.LinkResult
	for i := range edges {
		edge := &edges[i]
		if exact[edge.To] {
			end := ends[edge.To]
			end.DisplayKey = taskKey("#" + end.NativeID)
			links = append(links, entity.LinkResult{Edge: *edge, To: end})
		}
	}
	if latest == nil || mr.State != "open" || mr.Draft || !latest.AllowFailureSemantics || latest.Outcome != entity.CIFailed {
		return links, nil, nil
	}
	run, err := u.d.Code.RunAt(ctx, scope, s.OrganizationID, latest.RunID, seq)
	if errors.Is(err, entity.ErrNotFound) || errors.Is(err, entity.ErrForbidden) {
		return links, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	return links, failedRequiredCheck(&run), nil
}

func runForReviewAfter(a, b *entity.CIRunVersion) bool {
	at := func(v *entity.CIRunVersion) time.Time {
		if v.StartedAt != nil {
			return *v.StartedAt
		}
		return v.ObservedAt
	}
	diff := at(a).Compare(at(b))
	return diff > 0 || diff == 0 && bytes.Compare(a.RunID[:], b.RunID[:]) > 0
}

func failedRequiredCheck(run *entity.CIRun) *entity.MRRequiredCheck {
	if run.History != entity.AttemptHistoryComplete {
		return nil
	}
	type key struct{ job, fingerprint string }
	last := map[key]*entity.CIAttemptVersion{}
	for i := range run.Attempts {
		a := &run.Attempts[i]
		if a.RunID != run.Run.RunID {
			continue
		}
		k := key{a.JobKey, string(a.ConfigFingerprint)}
		if current, ok := last[k]; !ok || a.AttemptNo > current.AttemptNo {
			last[k] = a
		}
	}
	var result *entity.MRRequiredCheck
	for _, a := range last {
		if a.AllowFailure || a.FinishedAt == nil || a.Outcome != entity.CIFailed {
			continue
		}
		if result == nil || a.FinishedAt.After(result.FinishedAt) ||
			a.FinishedAt.Equal(result.FinishedAt) && bytes.Compare(a.AttemptID[:], result.AttemptID[:]) > 0 {
			result = &entity.MRRequiredCheck{
				RunID: a.RunID, AttemptID: a.AttemptID, Job: a.JobKey,
				ConfigFingerprint: a.ConfigFingerprint, FinishedAt: *a.FinishedAt,
			}
		}
	}
	return result
}

func mergeRequestURL(base string, provider entity.Provider, iid int) *string {
	u, err := url.Parse(base)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return nil
	}
	var route string
	switch provider {
	case entity.ProviderGitLab:
		route = "/-/merge_requests/"
	case entity.ProviderGitHub:
		route = "/pull/"
	default:
		return nil
	}
	u.RawQuery, u.Fragment, u.ForceQuery = "", "", false
	result := strings.TrimRight(u.String(), "/") + route + strconv.Itoa(iid)
	return &result
}

func (u *UseCase) Pipeline(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID) (entity.PipelineDetail, error) {
	seq, err := u.d.Code.ReportKnowledge(ctx, s.OrganizationID, nil)
	if err != nil {
		return entity.PipelineDetail{}, err
	}
	out, allowed, err := u.readPipeline(ctx, s, scope, id, "getPipeline", seq)
	if err != nil {
		return entity.PipelineDetail{}, err
	}
	out.Metrics, err = u.d.RunCalculator.TestCoverageAt(ctx, s.OrganizationID, pipelineReportScope(&out.Run, seq))
	if err != nil {
		return entity.PipelineDetail{}, err
	}
	r := &out.Run.Run
	if r.ObservedVia == entity.ViaImport {
		out.ImportReceiptID, err = u.importReceipt(ctx, s, r.Record)
		if err != nil {
			return entity.PipelineDetail{}, err
		}
	}
	at := r.ObservedAt
	if r.StartedAt != nil {
		at = *r.StartedAt
	}
	expected, err := u.d.PipelineChecks.ExpectedPipelineReports(ctx, allowed, s.OrganizationID, r.AreaID, at)
	if err != nil {
		return entity.PipelineDetail{}, err
	}
	out.Reports = pipelineReports(expected, out.Metrics.Reports)
	urls, err := u.gitLabCISourceURLs(ctx, allowed, s.OrganizationID, []entity.ID{r.ID})
	if link, ok := urls[r.RunID]; ok {
		out.SourceURL = &link
	}
	return out, err
}

func (u *UseCase) readPipeline(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID, op string, seq int64) (entity.PipelineDetail, entity.Scope, error) {
	scope, ends, err := u.codeScope(ctx, s, scope, op, []entity.ID{id})
	if err != nil {
		return entity.PipelineDetail{}, entity.Scope{}, err
	}
	if end, ok := ends[id]; !ok || end.Kind != entity.ObjectCIRun {
		return entity.PipelineDetail{}, entity.Scope{}, entity.ErrNotFound
	}
	run, err := u.d.Code.RunAt(ctx, scope, s.OrganizationID, id, seq)
	if err != nil {
		return entity.PipelineDetail{}, entity.Scope{}, err
	}
	if run.Run.MRID != nil {
		_, visible, err := u.codeScope(ctx, s, scope, op, []entity.ID{*run.Run.MRID})
		if err != nil {
			return entity.PipelineDetail{}, entity.Scope{}, err
		}
		if _, allowed := visible[*run.Run.MRID]; !allowed {
			run.Run.MRID = nil
		}
	}
	return entity.PipelineDetail{Run: run, Summary: u.d.RunCalculator.SummarizeRun(run)}, scope, nil
}

func (u *UseCase) PipelineAttempts(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID, q entity.AttemptQuery) (entity.AttemptList, error) {
	if q.Limit < 1 || q.Limit > 200 {
		return entity.AttemptList{}, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/limit", Code: entity.FieldOutOfRange}}}
	}
	issued := u.d.Clock.Now()
	if q.IssuedAt != nil {
		issued = *q.IssuedAt
		if issued.After(u.d.Clock.Now()) || u.d.Clock.Now().Sub(issued) > 24*time.Hour {
			return entity.AttemptList{}, entity.ErrInvalidCursor
		}
	}
	detail, allowed, err := u.readPipeline(ctx, s, scope, id, "listPipelineAttempts", math.MaxInt64)
	if err != nil {
		return entity.AttemptList{}, err
	}
	attempts := slices.Clone(detail.Run.Attempts)
	slices.SortFunc(attempts, func(a, b entity.CIAttemptVersion) int { return bytes.Compare(a.AttemptID[:], b.AttemptID[:]) })
	out := entity.AttemptList{IssuedAt: issued, Items: []entity.CIAttemptVersion{}, UsageSeconds: detail.Summary.UsageSeconds}
	for i := range attempts {
		attempt := &attempts[i]
		if q.Outcome != "" && attempt.Outcome != q.Outcome || q.After != nil && bytes.Compare(attempt.AttemptID[:], q.After[:]) <= 0 {
			continue
		}
		if len(out.Items) == q.Limit {
			last := out.Items[len(out.Items)-1].AttemptID
			out.Next = &last
			break
		}
		out.Items = append(out.Items, *attempt)
	}
	versions := make([]entity.ID, len(out.Items))
	for i := range out.Items {
		versions[i] = out.Items[i].ID
	}
	out.SourceURLs, err = u.gitLabCISourceURLs(ctx, allowed, s.OrganizationID, versions)
	return out, err
}

func (u *UseCase) gitLabCISourceURLs(ctx context.Context, scope entity.Scope, org entity.ID, versions []entity.ID) (map[entity.ID]string, error) {
	sources, err := u.d.Code.GitLabCISources(ctx, scope, org, versions)
	if err != nil {
		return nil, err
	}
	urls := make(map[entity.ID]string, len(sources))
	for _, source := range sources {
		id, err := strconv.ParseUint(source.NativeID, 10, 64)
		if err != nil || id == 0 {
			continue
		}
		route := "/-/pipelines/"
		if source.Kind == entity.ObjectCIAttempt {
			route = "/-/jobs/"
		}
		instance := entity.SourceInstance{BaseURL: source.InstanceURL}
		repository := entity.RepositoryVersion{WebURL: source.RepositoryURL, Path: source.RepositoryPath}
		if link := gitLabCIURL(instance, repository, source.ManifestPath, route+strconv.FormatUint(id, 10)); link != nil {
			urls[source.ObjectID] = *link
		}
	}
	return urls, nil
}
