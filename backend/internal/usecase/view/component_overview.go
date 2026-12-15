package view

import (
	"cmp"
	"context"
	"errors"
	"net/url"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (u *UseCase) ComponentOverview(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID) (entity.ComponentOverview, error) {
	org := s.OrganizationID
	component, err := u.d.Findings.Structure.ConfirmedComponent(ctx, org, id)
	if err != nil {
		return entity.ComponentOverview{}, err
	}
	sel, notes, err := u.findingSelection(ctx, s, scope, "getComponentOverview", []entity.ID{component.RepositoryAreaID}, entity.ID{}, "")
	if err != nil {
		return entity.ComponentOverview{}, err
	}
	if len(sel.Areas) == 0 {
		return entity.ComponentOverview{}, entity.ErrNotFound
	}
	sel.Components = []entity.ID{id}
	rows, err := u.d.Findings.Reader.Findings(ctx, org, sel)
	if err != nil {
		return entity.ComponentOverview{}, err
	}
	profiles, err := u.componentProfiles(ctx, org, scope, &component)
	if err != nil {
		return entity.ComponentOverview{}, err
	}
	var measurements entity.ComponentMeasurements
	if len(profiles) > 0 {
		measurements, err = u.d.Findings.Calculator.ComponentCodeFacts(ctx, org, component, profiles)
		if err != nil {
			return entity.ComponentOverview{}, err
		}
	}
	out := entity.ComponentOverview{
		Component: component, Counts: componentFindingCounts(rows), Facts: measurements.Facts,
		GitHistories: measurements.GitHistories, Functions: measurements.Functions, CloneReports: measurements.CloneReports, Notes: notes,
	}
	switch {
	case len(profiles) == 0:
		out.FactsReason = "code_profile_missing"
	case len(measurements.Facts) == 0:
		out.FactsReason = "code_report_missing"
	}
	for i := range out.Functions {
		example := &out.Functions[i]
		err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			source, err := u.d.Findings.Sources.GitLabFindingSource(ctx, org, component.RepositoryAreaID, example.ReportID)
			if err == nil {
				fn := &example.Function
				example.SourceURL = findingGitLabURL(source, example.SHA, &entity.FindingOccurrence{
					Path: fn.Path, LineStart: &fn.Start, LineEnd: &fn.End,
				})
			}
			return err
		})
		if err != nil {
			return entity.ComponentOverview{}, err
		}
	}
	for i := range out.GitHistories {
		h := &out.GitHistories[i]
		err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			src, e := u.d.Findings.Sources.GitLabFindingSource(ctx, org, component.RepositoryAreaID, h.ReportID)
			if e == nil {
				h.CommitURL = gitLabCIURL(entity.SourceInstance{BaseURL: src.InstanceURL}, entity.RepositoryVersion{WebURL: src.RepositoryURL}, src.ProjectPath, "/-/commit/"+h.History.SHA)
			}
			return e
		})
		if err != nil {
			return entity.ComponentOverview{}, err
		}
	}
	if err := u.componentCloneSources(ctx, org, component.RepositoryAreaID, out.CloneReports); err != nil {
		return entity.ComponentOverview{}, err
	}
	if u.d.Findings.RepositoryInfo != nil {
		err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			repository, err := u.d.Findings.RepositoryInfo.ReadRepositoryVersion(ctx, org, component.RepositoryAreaID)
			out.RepositoryName = cmp.Or(repository.Name, repository.Path)
			if origin, e := url.Parse(repository.WebURL); e == nil && strings.EqualFold(origin.Hostname(), "github.com") {
				for i := range out.GitHistories {
					h := &out.GitHistories[i]
					if h.CommitURL == nil {
						h.CommitURL = sourceURL(strings.TrimSuffix(repository.WebURL, ".git"), "/commit/"+h.History.SHA)
					}
				}
			}
			return err
		})
		if err != nil && !errors.Is(err, entity.ErrNotFound) {
			return entity.ComponentOverview{}, err
		}
	}
	return out, nil
}

func (u *UseCase) componentCloneSources(ctx context.Context, org, area entity.ID, reports []entity.ComponentCloneReport) error {
	if len(reports) == 0 {
		return nil
	}
	return u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		for i := range reports {
			report := &reports[i]
			source, err := u.d.Findings.Sources.GitLabFindingSource(ctx, org, area, report.ReportID)
			if err != nil {
				return err
			}
			report.CommitURL = gitLabCIURL(entity.SourceInstance{BaseURL: source.InstanceURL},
				entity.RepositoryVersion{WebURL: source.RepositoryURL}, source.ProjectPath, "/-/tree/"+report.SHA)
			for j := range report.Locations {
				location := &report.Locations[j]
				location.SourceURL = findingGitLabURL(source, report.SHA, &entity.FindingOccurrence{
					Path: location.Path, LineStart: &location.Start, LineEnd: &location.End,
				})
			}
		}
		return nil
	})
}

func (u *UseCase) componentProfiles(ctx context.Context, org entity.ID, scope entity.Scope, component *entity.Component) ([]entity.ProfileEntry, error) {
	links, err := u.findingProjectAreas(ctx, org)
	if err != nil {
		return nil, err
	}
	projects := scope.Projects()
	var selected []entity.ID
	for _, l := range links {
		if l.To == component.RepositoryAreaID && (scope.Whole() || slices.Contains(projects, l.From)) && !slices.Contains(selected, l.From) {
			selected = append(selected, l.From)
		}
	}
	return u.d.Findings.Reader.ComponentCodeProfiles(ctx, org, component.ID, selected)
}

type findingCountKey struct{ kind, state string }

func componentFindingCounts(rows []entity.FindingDetail) []entity.ComponentFindingCount {
	groups := map[findingCountKey]map[entity.ID]struct{}{}
	add := func(kind, state string, id entity.ID) {
		key := findingCountKey{kind, state}
		if groups[key] == nil {
			groups[key] = map[entity.ID]struct{}{}
		}
		groups[key][id] = struct{}{}
	}
	for i := range rows {
		f := &rows[i]
		switch f.State {
		case entity.FindingOpen, entity.FindingNewlyObserved, entity.FindingResolved:
			add(f.Kind, f.State, f.ID)
		}
		for i := range f.Exceptions {
			v := &f.Exceptions[i]
			if v.Status == entity.ExceptionApproved {
				add(f.Kind, v.Type, v.DecisionID)
			}
		}
	}
	out := make([]entity.ComponentFindingCount, 0, len(groups))
	for key, ids := range groups {
		out = append(out, entity.ComponentFindingCount{Kind: key.kind, State: key.state, Count: len(ids)})
	}
	slices.SortFunc(out, func(a, b entity.ComponentFindingCount) int {
		return cmp.Or(cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.State, b.State))
	})
	return out
}
