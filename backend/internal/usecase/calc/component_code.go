package calc

import (
	"cmp"
	"context"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type CodeSources interface {
	CodeReportSources(context.Context, entity.ID, []entity.ID) (map[entity.ID]entity.CodeReportSource, error)
}

type CodeExampleReader interface {
	SummaryCodeFacts(context.Context, entity.ID, entity.ID) (*entity.CodeReport, error)
}

type codeStream struct {
	profile, producer, format string
	source                    entity.CodeReportSource
}

func (u *UseCase) ComponentCodeFacts(ctx context.Context, org entity.ID, component entity.Component, profiles []entity.ProfileEntry) (entity.ComponentMeasurements, error) {
	selected := map[string][]entity.CodeReportSource{}
	var ids []string
	for _, p := range profiles {
		if _, ok := selected[p.ProfileID]; !ok {
			ids = append(ids, p.ProfileID)
		}
		selected[p.ProfileID] = append(selected[p.ProfileID], entity.CodeReportSource{Mode: p.Mode, Language: p.Language})
	}
	var out entity.ComponentMeasurements
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		out = entity.ComponentMeasurements{}
		revisions, err := u.d.Repo.ComponentCodeRevisions(ctx, org, component, ids)
		if err != nil || len(revisions) == 0 {
			return err
		}
		reports := make([]entity.ID, len(revisions))
		for i := range revisions {
			reports[i] = revisions[i].ReportID
		}
		sources, err := u.d.CodeSources.CodeReportSources(ctx, org, reports)
		if err != nil {
			return err
		}
		seen := map[codeStream]bool{}
		for i := range revisions {
			r := &revisions[i]
			source := sources[r.ReportID]
			key := codeStream{r.ProfileID, r.Producer, r.Format, source}
			if !slices.Contains(selected[r.ProfileID], source) || seen[key] {
				continue
			}
			points, err := u.d.Repo.RevisionPoints(ctx, org, r.ID)
			if err != nil {
				return err
			}
			seen[key] = true
			for i := range points {
				out.Facts = append(out.Facts, entity.ComponentCodeFact{
					SeriesPoint: points[i], Source: source.Mode, Producer: r.Producer, Language: source.Language, Window: r.Window,
				})
			}
			if err := u.componentCodeExamples(ctx, org, r, source, &out); err != nil {
				return err
			}
		}
		return nil
	})
	return out, err
}

func (u *UseCase) componentCodeExamples(ctx context.Context, org entity.ID, revision *entity.ComponentCodeRevision, source entity.CodeReportSource, out *entity.ComponentMeasurements) error {
	builtinClone := revision.Format == entity.CodeFormatJscpd && revision.Producer == "jscpd" && source.Mode == entity.CheckModeBuiltin
	if u.d.CodeExamples == nil || !entity.ValidGitSHA(revision.SHA) || (revision.Format != entity.CodeFormatLizard && !builtinClone) {
		return nil
	}
	report, err := u.d.CodeExamples.SummaryCodeFacts(ctx, org, revision.ReportID)
	if err != nil {
		return err
	}
	if report != nil && report.Facts.GitHistory != nil && report.Facts.GitHistory.SHA == revision.SHA && source.Mode == entity.CheckModeBuiltin {
		out.GitHistories = append(out.GitHistories, entity.ComponentGitHistory{ReportID: revision.ReportID, Language: source.Language, History: report.Facts.GitHistory})
	}
	if builtinClone {
		evidence := componentCloneEvidence(report)
		evidence.ReportID, evidence.SHA, evidence.Language = revision.ReportID, revision.SHA, source.Language
		out.CloneReports = append(out.CloneReports, evidence)
	} else if fn := measuredFunction(report); fn != nil {
		out.Functions = append(out.Functions, entity.ComponentMeasuredFunction{
			Function: *fn, Thresholds: report.Facts.Thresholds, ReportID: revision.ReportID, Producer: revision.Producer, SHA: revision.SHA,
		})
	}
	return nil
}

func measuredFunction(report *entity.CodeReport) *entity.CodeFunction {
	if report == nil {
		return nil
	}
	thresholds := report.Facts.Thresholds
	above := func(f *entity.CodeFunction) bool {
		return thresholds != nil && (f.CCN > thresholds.CCN || f.NLOC > thresholds.NLOC)
	}
	var selected *entity.CodeFunction
	for i := range report.Facts.Functions {
		f := &report.Facts.Functions[i]
		if f.Start < 1 || f.End < f.Start || f.Path == "" {
			continue
		}
		if selected == nil || above(f) && !above(selected) ||
			above(f) == above(selected) && cmp.Or(cmp.Compare(f.CCN, selected.CCN), cmp.Compare(f.NLOC, selected.NLOC)) > 0 {
			selected = f
		}
	}
	return selected
}
