package view

import (
	"cmp"
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type docsQualityReader interface {
	DocumentationReportsAt(context.Context, entity.ID, *entity.DocumentationRoot, string, int64) ([]entity.DocsReport, []entity.DocsFinding, error)
}

func (u *UseCase) documentationQuality(ctx context.Context, org entity.ID, check *entity.DocumentationCheck, inventory *entity.DocumentationInventory,
	seq int64,
) (*entity.DocumentationQuality, error) {
	reader, ok := u.d.Documentation.Reports.(docsQualityReader)
	if !ok || u.d.Quality == nil {
		return nil, nil
	}
	reports, _, err := reader.DocumentationReportsAt(ctx, org, &inventory.Root, check.SHA, seq)
	if err != nil {
		return nil, err
	}
	if len(reports) == 0 {
		return nil, nil
	}
	out := &entity.DocumentationQuality{RootID: inventory.Root.ID, PathPrefix: inventory.Root.PathPrefix, SHA: check.SHA}
	visible := make(map[entity.ID]*entity.DocumentVersion, len(inventory.Documents))
	paths := make(map[string]*entity.DocumentVersion, len(inventory.Documents))
	for i := range inventory.Documents {
		doc := &inventory.Documents[i]
		if doc.ACLState == "known" && !doc.Restricted {
			visible[doc.ID], paths[doc.Path] = doc, doc
		}
	}
	points := u.d.Quality.DocumentationQuality(inventory, reports, u.d.Clock.Now().UTC())
	for i := range points {
		point := &points[i]
		out.Metrics = append(out.Metrics, documentationMeasurement(*point, check, visible))
		if point.MetricID == "D02" {
			out.Metrics = append(out.Metrics, documentFormatMeasurements(*point, check, visible)...)
		}
	}
	for i := range reports {
		r := &reports[i]
		if r.Kind != entity.AnalysisDocs || r.Quality == nil {
			continue
		}
		out.BaseSHA, out.ImpactState = r.Quality.BaseSHA, r.Quality.ImpactState
		for j := range r.Quality.Impact {
			impact := &r.Quality.Impact[j]
			if doc := paths[impact.DocumentPath]; doc != nil {
				out.Impact = append(out.Impact, documentationObligation(*impact, doc, check, r.Quality.BaseSHA))
			} else {
				out.ImpactLimited = true
			}
		}
	}
	return out, nil
}

func documentationObligation(impact envelope.DocsImpact, doc *entity.DocumentVersion, check *entity.DocumentationCheck, baseSHA string) entity.DocumentationImpact {
	out := entity.DocumentationImpact{DocsImpact: impact, DocumentID: doc.ID, DocumentURL: documentationURL(*check, check.SHA, doc.Path)}
	if out.DocumentURL != nil && impact.Anchor != "" && impact.State != "anchor_missing" && impact.State != "unknown" {
		out.DocumentURL = new(*out.DocumentURL + "#" + url.PathEscape(impact.Anchor))
	}
	if impact.SourceBefore {
		out.BeforeURL = documentationURL(*check, baseSHA, impact.SourcePath)
	}
	if impact.SourceAfter {
		out.AfterURL = documentationURL(*check, check.SHA, impact.SourcePath)
	}
	return out
}

func documentationMeasurement(point entity.SeriesPoint, check *entity.DocumentationCheck, visible map[entity.ID]*entity.DocumentVersion) entity.ScopedMetric {
	const preview = 12
	out := entity.ScopedMetric{SeriesPoint: point}
	out.Contributions = nil
	seen := map[entity.ID]bool{}
	for _, row := range point.Contributions {
		if len(out.Evidence) == preview {
			break
		}
		doc := visible[row.ObjectID]
		if doc == nil || seen[doc.ID] || ((point.MetricID == "D08" || point.MetricID == "D12" || point.MetricID == "D13") && row.Role != entity.RoleNumerator) {
			continue
		}
		seen[doc.ID] = true
		out.Evidence = append(out.Evidence, entity.ScopedMetricEvidence{
			ID: doc.ID, Label: doc.Path, URL: documentationURL(*check, check.SHA, doc.Path),
		})
	}
	return out
}

func documentFormatMeasurements(point entity.SeriesPoint, check *entity.DocumentationCheck, visible map[entity.ID]*entity.DocumentVersion) []entity.ScopedMetric {
	type formatBreakdown struct {
		Format  string                       `json:"format"`
		Quality envelope.DocsQualityDocument `json:"quality"`
	}
	groups := map[string][]entity.Contribution{}
	for _, row := range point.Contributions {
		var details formatBreakdown
		if json.Unmarshal(row.Evidence, &details) != nil || details.Format == "" {
			continue
		}
		group := details.Format + " / " + cmp.Or(strings.TrimSpace(details.Quality.Language), "—")
		groups[group] = append(groups[group], row)
	}
	out := make([]entity.ScopedMetric, 0, len(groups))
	for group, options := range groups {
		m := point
		m.Contributions = options
		n := 0
		for _, row := range options {
			if row.Role == entity.RoleNumerator {
				n++
			}
		}
		m.Numerator, m.Denominator, m.Value = new(float64(n)), new(float64(len(options))), new(float64(n)/float64(len(options)))
		measure := documentationMeasurement(m, check, visible)
		measure.Group = group
		out = append(out, measure)
	}
	slices.SortFunc(out, func(a, b entity.ScopedMetric) int { return strings.Compare(a.Group, b.Group) })
	return out
}
