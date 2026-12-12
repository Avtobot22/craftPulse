package view

import (
	"context"
	"errors"
	"slices"
	"strconv"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) GetTask(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID) (entity.TaskDetail, error) {
	org := s.OrganizationID
	cut, err := u.taskCut(ctx, org, nil)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	visible, ends, err := u.codeScope(ctx, s, scope, _getTask, []entity.ID{id})
	if err != nil {
		return entity.TaskDetail{}, err
	}
	end := ends[id]
	if end.Kind != entity.ObjectTask {
		return entity.TaskDetail{}, entity.ErrNotFound
	}
	area, err := u.d.Tasks.Facts.VisibleTaskFacts(ctx, visible, org, end, cut.seq)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	if len(area.Tasks) == 0 {
		return entity.TaskDetail{}, entity.ErrNotFound
	}
	structure, err := u.taskStructure(ctx, org, scope, cut.asOf)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	read, err := u.taskRead(ctx, org, cut, structure, []entity.ID{end.AreaID})
	if err != nil {
		return entity.TaskDetail{}, err
	}
	summary, facts, err := read.summary(ctx, &area.Tasks[0], end.InstanceID, area.Events)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	facts.Refs = map[entity.ID]entity.ObjectRef{id: {
		ID: id, Kind: entity.ObjectTask, DisplayKey: taskKey(summary.Version.TaskKey), Title: taskKey(summary.Version.Title), SourceURL: summary.SourceURL,
	}}
	out := entity.TaskDetail{TaskSummary: summary}
	if assignee := summary.Version.AssigneeAccountID; assignee != nil {
		accounts, err := u.sourceAccounts(ctx, org, []entity.ID{*assignee})
		if err != nil {
			return entity.TaskDetail{}, err
		}
		out.AssigneeName = sourceActorName(accounts[*assignee])
	}
	if summary.SourceURL == nil {
		out.ImportReceiptID, err = u.importReceipt(ctx, s, summary.Version.Record)
		if err != nil {
			return entity.TaskDetail{}, err
		}
	}
	if err := read.linkedFacts(ctx, s, scope, facts, &out); err != nil {
		return entity.TaskDetail{}, err
	}
	out.ProductionDelivery, err = read.taskProductionDelivery(ctx, s, &out, facts)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	if err := read.relatedTasks(ctx, s, scope, end, &out); err != nil {
		return entity.TaskDetail{}, err
	}
	out.Epic, err = read.epicDetail(ctx, s, visible, end, &out.Version)
	if err != nil {
		return entity.TaskDetail{}, err
	}
	if err := u.taskObservations(ctx, s, scope, facts, &out); err != nil {
		return entity.TaskDetail{}, err
	}
	out.RequirementRuns, err = u.requirementRuns(ctx, s, summary, cut, nil)
	return out, err
}

func (u *UseCase) importReceipt(ctx context.Context, s entity.Subject, ref entity.RecordRef) (*entity.ID, error) {
	if u.d.Tasks.Receipts == nil || ref.ReceiptID.IsZero() {
		return nil, nil
	}
	rc, err := u.d.Tasks.Receipts.Receipt(ctx, s, ref.ReceiptID)
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return nil, nil
	}
	if err != nil || rc.Channel != entity.ChannelImport {
		return nil, err
	}
	return &rc.ID, nil
}

func (u *UseCase) taskObservations(ctx context.Context, s entity.Subject, scope entity.Scope, facts *entity.TaskObservationFacts, out *entity.TaskDetail) error {
	for _, provider := range u.d.Tasks.Observations {
		rows, hidden, err := provider(ctx, s, scope, facts)
		if err != nil {
			return err
		}
		out.Observations = append(out.Observations, rows...)
		if hidden && !slices.Contains(out.Redactions, "observations") {
			out.Redactions = append(out.Redactions, "observations")
		}
	}
	if len(out.Observations) > 1 {
		out.Observations = slices.DeleteFunc(out.Observations, func(o entity.TaskObservation) bool {
			return o.Kind == entity.ObservationUnknown && o.Question == entity.QuestionDelayReason
		})
	}
	u.d.Tasks.Calculator.SortTaskObservations(out.Observations)
	return nil
}

type taskMRLinks struct {
	scope     entity.Scope
	edges     []entity.LinkEdge
	ends      map[entity.ID]entity.LinkEnd
	confirmed []entity.ID
	hidden    bool
}

func (u *UseCase) taskMRs(ctx context.Context, s entity.Subject, scope entity.Scope, op string, tasks []entity.ID, seq int64, onlyConfirmed bool) (taskMRLinks, error) {
	if len(tasks) == 0 {
		return taskMRLinks{}, nil
	}
	edges, err := u.d.CodeLinks.TaskMREdgesAt(ctx, s.OrganizationID, tasks, seq)
	if err != nil {
		return taskMRLinks{}, err
	}
	edges = slices.DeleteFunc(edges, func(e entity.LinkEdge) bool {
		return e.Type != entity.LinkTaskMR || e.Status == entity.LinkRejected || !slices.Contains(tasks, e.From) ||
			(onlyConfirmed && e.Status != entity.LinkConfirmed)
	})
	if len(edges) == 0 {
		return taskMRLinks{}, nil
	}
	// A confirmation is stored alongside its original candidate. Show the pair once.
	confirmed := make(map[[2]entity.ID]bool)
	for i := range edges {
		e := &edges[i]
		if e.Status == entity.LinkConfirmed {
			confirmed[[2]entity.ID{e.From, e.To}] = true
		}
	}
	edges = slices.DeleteFunc(edges, func(e entity.LinkEdge) bool {
		return e.Status == entity.LinkCandidate && confirmed[[2]entity.ID{e.From, e.To}]
	})
	ids := make([]entity.ID, 0, len(edges))
	for i := range edges {
		ids = append(ids, edges[i].To)
	}
	allowed, ends, err := u.codeScope(ctx, s, scope, op, ids)
	if err != nil {
		return taskMRLinks{}, err
	}
	out := taskMRLinks{scope: allowed, edges: edges, ends: ends}
	for i := range edges {
		edge := &edges[i]
		if ends[edge.To].Kind != entity.ObjectMergeRequest {
			out.hidden = true
		} else if edge.Status == entity.LinkConfirmed {
			out.confirmed = append(out.confirmed, edge.To)
		}
	}
	return out, nil
}

func (r *taskRead) linkedFacts(ctx context.Context, s entity.Subject, scope entity.Scope, f *entity.TaskObservationFacts, out *entity.TaskDetail) error {
	u := r.uc
	links, err := u.taskMRs(ctx, s, scope, _getTask, []entity.ID{f.Task.TaskID}, f.KnowledgeSeq, false)
	if err != nil {
		return err
	}
	var confirmed, reviewAreas []entity.ID
	heads := map[entity.ID]string{}
	hidden := links.hidden
	for i := range links.edges {
		edge := &links.edges[i]
		end := links.ends[edge.To]
		if end.Kind != entity.ObjectMergeRequest {
			continue
		}
		facts, err := u.d.Tasks.Facts.TaskMRFacts(ctx, links.scope, r.org, end, r.cut.seq)
		if errors.Is(err, entity.ErrNotFound) {
			hidden = true
			continue
		}
		if err != nil {
			return err
		}
		mr := &facts.MRs[0]
		ref, err := r.taskMRRef(ctx, links.scope, end, mr)
		if err != nil {
			return err
		}
		f.Refs[end.ID] = ref
		f.Links = append(f.Links, *edge)
		out.Links = append(out.Links, entity.TaskViewLink{Edge: *edge, To: ref})
		if edge.Status == entity.LinkConfirmed {
			confirmed = append(confirmed, end.ID)
			heads[end.ID] = mr.HeadSHA
			if !slices.Contains(reviewAreas, mr.AreaID) {
				reviewAreas = append(reviewAreas, mr.AreaID)
			}
			f.Reviews = append(f.Reviews, facts)
			f.MRRevisions = append(f.MRRevisions, facts.MRRevisions...)
		}
	}
	f.TaskMRsUnavailable = hidden
	if len(confirmed) > 0 {
		f.ReviewCollection, err = u.d.Tasks.Collection.MRCollection(ctx, r.org, reviewAreas)
		if err != nil {
			return err
		}
		runsHidden, err := r.linkedRuns(ctx, s, scope, f, out, confirmed, heads)
		if err != nil {
			return err
		}
		hidden = hidden || runsHidden
	}
	if hidden {
		out.Redactions = []string{"links", "observations"}
	}
	return nil
}

func (r *taskRead) taskMRRef(ctx context.Context, scope entity.Scope, end entity.LinkEnd, mr *entity.MRVersion) (entity.ObjectRef, error) {
	ref := entity.ObjectRef{ID: end.ID, Kind: entity.ObjectMergeRequest, Title: taskKey(mr.Title)}
	if mr.IID == nil {
		return ref, nil
	}
	key := "!" + strconv.Itoa(*mr.IID)
	ref.DisplayKey = &key
	repo, err := r.repository(ctx, scope, end.AreaID)
	if err != nil {
		return ref, err
	}
	src, err := r.instance(ctx, end.InstanceID)
	if err != nil {
		return ref, err
	}
	if src.Provider == entity.ProviderGitHub {
		key = "#" + strconv.Itoa(*mr.IID)
	}
	ref.SourceURL = mergeRequestURL(repo.WebURL, src.Provider, *mr.IID)
	return ref, nil
}

func (r *taskRead) repository(ctx context.Context, scope entity.Scope, area entity.ID) (entity.RepositoryVersion, error) {
	if v, ok := r.repositories[area]; ok {
		return v, nil
	}
	v, err := r.uc.d.Code.Repository(ctx, scope, r.org, area)
	if err != nil && !errors.Is(err, entity.ErrNotFound) {
		return v, err
	}
	if r.repositories == nil {
		r.repositories = make(map[entity.ID]entity.RepositoryVersion)
	}
	r.repositories[area] = v
	return v, nil
}

func pipelineEdges(edges []entity.LinkEdge, mrs []entity.ID) []entity.LinkEdge {
	return slices.DeleteFunc(edges, func(e entity.LinkEdge) bool {
		return e.Type != entity.LinkMRRun || e.Status != entity.LinkConfirmed || !slices.Contains(mrs, e.From)
	})
}

func (u *UseCase) taskRunEnds(ctx context.Context, s entity.Subject, scope entity.Scope, op string, edges []entity.LinkEdge) (entity.Scope, map[entity.ID]entity.LinkEnd, error) {
	ids := make([]entity.ID, len(edges))
	for i := range edges {
		ids[i] = edges[i].To
	}
	return u.codeScope(ctx, s, scope, op, ids)
}

func (r *taskRead) linkedRuns(ctx context.Context, s entity.Subject, scope entity.Scope, f *entity.TaskObservationFacts, out *entity.TaskDetail,
	mrs []entity.ID, heads map[entity.ID]string,
) (bool, error) {
	u := r.uc
	runs, err := u.d.CodeLinks.MREdgesAt(ctx, r.org, mrs, r.cut.seq)
	if err != nil {
		return false, err
	}
	runs = pipelineEdges(runs, mrs)
	if len(runs) == 0 {
		return false, nil
	}
	allowed, ends, err := u.taskRunEnds(ctx, s, scope, _getTask, runs)
	if err != nil {
		return false, err
	}
	hidden := false
	for i := range runs {
		edge := &runs[i]
		end := ends[edge.To]
		if end.Kind != entity.ObjectCIRun {
			hidden = true
			continue
		}
		run, err := u.d.Code.RunAt(ctx, allowed, r.org, edge.To, r.cut.seq)
		if errors.Is(err, entity.ErrNotFound) {
			continue
		}
		if err != nil {
			return false, err
		}
		if run.Run.SHA == "" || run.Run.SHA != heads[edge.From] {
			continue
		}
		ref := entity.ObjectRef{Kind: entity.ObjectCIRun, ID: edge.To}
		if end.NativeID != "" {
			key := "#" + end.NativeID
			ref.DisplayKey = &key
		}
		f.Refs[edge.To] = ref
		f.Links = append(f.Links, *edge)
		f.CI.Runs = append(f.CI.Runs, run.Run)
		for i := range run.Attempts {
			if run.Attempts[i].RunID == run.Run.RunID {
				f.CI.Attempts = append(f.CI.Attempts, run.Attempts[i])
			}
		}
		out.Links = append(out.Links, entity.TaskViewLink{Edge: *edge, To: ref})
	}
	return hidden, nil
}

// requirementRuns verifies current visibility of the pipeline and its attempts before exposing a match.
func (u *UseCase) requirementRuns(ctx context.Context, s entity.Subject, task entity.TaskSummary, cut taskCut, deployment *entity.TaskReadinessDeployment) ([]entity.RequirementRun, error) {
	if task.ProjectID == nil || !entity.ValidRequirementKey(task.Version.TaskKey) {
		return nil, nil
	}
	var revision string
	if deployment != nil {
		revision = deployment.Revision
	}
	ids, err := u.d.Code.RequirementRunIDsForTask(ctx, s.OrganizationID, *task.ProjectID, task.Version, cut.asOf, cut.seq, revision)
	if err != nil || len(ids) == 0 {
		return nil, err
	}
	scope, err := u.d.Access.Authorize(ctx, s, entity.AccessRequest{Operation: _getTask, Action: "ci.read", Optional: true})
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var matches []entity.RequirementRun
	for _, id := range ids {
		detail, _, err := u.readPipeline(ctx, s, scope, id, _getTask, cut.seq)
		if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		run := detail.Run.Run
		if deployment != nil && (run.SHA != deployment.Revision || run.AreaID != deployment.AreaID) {
			continue
		}
		page, err := u.d.Code.PipelineTestExecutions(ctx, s.OrganizationID, pipelineReportScope(&detail.Run, cut.seq), entity.TestExecutionQuery{Requirement: task.Version.TaskKey, Limit: 1})
		if err != nil {
			return nil, err
		}
		if len(page.Items) > 0 {
			matches = append(matches, entity.RequirementRun{ID: id, SHA: run.SHA, Ref: run.RefName, StartedAt: run.StartedAt})
			if len(matches) == 20 {
				break
			}
		}
	}
	return matches, nil
}
