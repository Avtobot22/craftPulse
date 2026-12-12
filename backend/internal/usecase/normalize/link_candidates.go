package normalize

import (
	"bytes"
	"context"
	"encoding/json"
	"maps"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

var taskKeyPattern = regexp.MustCompile(`[A-Z][A-Z0-9_]*-\d+`)

func taskKeys(text string) []string {
	var out []string
	for _, at := range taskKeyPattern.FindAllStringIndex(text, -1) {
		before, _ := utf8.DecodeLastRuneInString(text[:at[0]])
		after, _ := utf8.DecodeRuneInString(text[at[1]:])
		word := func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }
		if word(before) || word(after) {
			continue
		}
		key := text[at[0]:at[1]]
		if !slices.Contains(out, key) {
			out = append(out, key)
		}
	}
	return out
}

func (w *writer) linkCandidates(ctx context.Context) error {
	if len(w.linkMRIDs)+len(w.linkTaskKeys)+len(w.linkPullURLs)+len(w.linkRepositoryIDs) == 0 {
		return nil
	}
	links, err := w.u.d.Accounts.ProjectAreas(ctx, w.org, w.now)
	if err != nil {
		return err
	}
	byProject := map[entity.ID][]entity.ID{}
	affected := map[entity.ID]bool{}
	for _, l := range links {
		byProject[l.From] = append(byProject[l.From], l.To)
	}
	for a := range w.changes {
		affected[a] = true
	}
	areas := []entity.ID{}
	for a := range affected {
		areas = append(areas, a)
	}
	for _, group := range byProject {
		if slices.ContainsFunc(group, func(a entity.ID) bool { return affected[a] }) {
			areas = union(areas, group)
		}
	}
	mrs, err := w.u.d.Repo.LinkMRVersions(ctx, w.org, entity.LinkMRFilter{Areas: areas, MRIDs: w.linkMRIDs, TaskKeys: w.linkTaskKeys, PullURLs: w.linkPullURLs, Repositories: w.linkRepositoryIDs})
	if err != nil {
		return err
	}
	areasByMR := map[entity.ID][]entity.ID{}
	allAreas := []entity.ID{}
	allKeys := map[string]bool{}
	for i := range mrs {
		mr := &mrs[i]
		for _, group := range byProject {
			if slices.Contains(group, mr.AreaID) {
				areasByMR[mr.MRID] = union(areasByMR[mr.MRID], group)
			}
		}
		allAreas = union(allAreas, areasByMR[mr.MRID])
		for _, key := range unionKeys(taskKeys(mr.SourceBranch), taskKeys(mr.Title)) {
			allKeys[key] = true
		}
	}
	explicit := map[entity.ID][]entity.LinkProposal{}
	if len(areasByMR) > 0 {
		explicit, err = w.pullProposals(ctx, allAreas, areasByMR)
		if err != nil {
			return err
		}
	}
	tasks, err := w.u.d.Repo.LinkTaskVersions(ctx, w.org, allAreas, slices.Sorted(maps.Keys(allKeys)))
	if err != nil {
		return err
	}
	tasksByKey := map[string][]*entity.TaskVersion{}
	for i := range tasks {
		t := &tasks[i]
		tasksByKey[t.TaskKey] = append(tasksByKey[t.TaskKey], t)
	}
	var changedTasks []entity.ID
	for i := range mrs {
		mr := &mrs[i]
		fields := []struct {
			value, field string
			method       entity.LinkMethod
		}{
			{mr.SourceBranch, "source_branch", entity.LinkBranchKey}, {mr.Title, "title", entity.LinkTitleKey},
		}
		byKey := map[string][]entity.ID{}
		for _, key := range unionKeys(taskKeys(mr.SourceBranch), taskKeys(mr.Title)) {
			for _, t := range tasksByKey[key] {
				if slices.Contains(areasByMR[mr.MRID], t.AreaID) {
					byKey[key] = append(byKey[key], t.TaskID)
				}
			}
		}
		proposals := explicit[mr.MRID]
		for _, f := range fields {
			for _, key := range taskKeys(f.value) {
				for _, task := range byKey[key] {
					evidence, err := json.Marshal(struct {
						Field     string `json:"field"`
						Fragment  string `json:"fragment"`
						Ambiguous bool   `json:"ambiguous"`
					}{f.field, key, len(byKey[key]) > 1})
					if err != nil {
						return err
					}
					proposals = append(proposals, entity.LinkProposal{Type: entity.LinkTaskMR, From: task, To: mr.MRID, Method: f.method, Record: &mr.Record, Evidence: evidence})
				}
			}
		}
		affectedTasks, err := w.u.d.Links.ReconcileCandidates(ctx, w.org, mr.MRID, proposals)
		if err != nil {
			return err
		}
		if len(affectedTasks) > 0 {
			changedTasks = union(changedTasks, affectedTasks)
			w.changes.add(mr.AreaID, "task_mr", &mr.OpenedAt)
		}
	}
	if len(changedTasks) > 0 {
		ends, err := w.u.d.Repo.LinkEnds(ctx, w.org, changedTasks)
		if err != nil {
			return err
		}
		for _, end := range ends {
			w.changes.add(end.AreaID, "task_mr", nil)
		}
	}
	return nil
}

func unionKeys(a, b []string) []string {
	for _, key := range b {
		if !slices.Contains(a, key) {
			a = append(a, key)
		}
	}
	return a
}

// A partial or inaccessible panel is not evidence that previously observed PRs have been unlinked.
func preserveUnreadDevelopment(current, previous []byte) ([]byte, error) {
	if len(previous) == 0 || !bytes.Contains(current, []byte(envelope.JiraDevelopmentReadState)) {
		return current, nil
	}
	var next, prior map[string]*string
	if err := json.Unmarshal(current, &next); err != nil {
		return nil, err
	}
	if state := next[envelope.JiraDevelopmentReadState]; state == nil || *state != "unavailable" {
		return current, nil
	}
	if err := json.Unmarshal(previous, &prior); err != nil {
		return nil, err
	}
	for key, source := range prior {
		if source != nil && *source == envelope.JiraDevelopmentSource && strings.HasPrefix(key, envelope.JiraPullFieldPrefix) {
			next[key] = source
		}
	}
	return json.Marshal(next)
}

func pullURLs(raw []byte) []string {
	var fields map[string]*string
	if len(raw) == 0 || json.Unmarshal(raw, &fields) != nil {
		return nil
	}
	var urls []string
	for key := range fields {
		if url, found := strings.CutPrefix(key, envelope.JiraPullFieldPrefix); found {
			urls = append(urls, url)
		}
	}
	return urls
}

func (w *writer) pullProposals(ctx context.Context, areas []entity.ID, permitted map[entity.ID][]entity.ID) (map[entity.ID][]entity.LinkProposal, error) {
	matches, err := w.u.d.Repo.GitHubPullTasks(ctx, w.org, areas, slices.Collect(maps.Keys(permitted)))
	if err != nil {
		return nil, err
	}
	out := map[entity.ID][]entity.LinkProposal{}
	for i := range matches {
		m := &matches[i]
		if !slices.Contains(permitted[m.MR], m.TaskArea) {
			continue
		}
		origin := entity.JiraPullLinkOrigin
		if m.Field == envelope.JiraDevelopmentSource {
			origin = entity.JiraDevelopmentLinkOrigin
		}
		evidence, err := json.Marshal(map[string]string{"origin": origin, "field": m.Field, "fragment": m.URL})
		if err != nil {
			return nil, err
		}
		out[m.MR] = append(out[m.MR], entity.LinkProposal{Type: entity.LinkTaskMR, From: m.Task, To: m.MR, Method: entity.LinkSourceExplicit, Record: &m.Record, Evidence: evidence})
	}
	return out, nil
}
