package handler

import (
	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func scopedMetricsBody(in []entity.ScopedMetric) []openapi.ScopedMetric {
	out := make([]openapi.ScopedMetric, len(in))
	for i := range in {
		m := &in[i]
		r := openapi.ScopedMetric{
			MetricId: m.MetricID, Estimator: optional(m.Estimator), Group: optional(m.Group),
			Value: metricValue(m.Unit, &m.Point), Evidence: make([]openapi.ScopedMetricEvidence, len(m.Evidence)),
		}
		for j, e := range m.Evidence {
			r.Evidence[j] = openapi.ScopedMetricEvidence{Id: uuid.UUID(e.ID), Label: e.Label, Url: e.URL}
		}
		out[i] = r
	}
	return out
}

func documentationQualityBody(in []entity.DocumentationQuality) []openapi.DocumentationQuality {
	out := make([]openapi.DocumentationQuality, len(in))
	for i := range in {
		q := &in[i]
		r := openapi.DocumentationQuality{
			RootId: uuid.UUID(q.RootID), PathPrefix: q.PathPrefix, Sha: q.SHA, BaseSha: optional(q.BaseSHA),
			Metrics: scopedMetricsBody(q.Metrics), Impact: make([]openapi.DocumentationImpactEvidence, len(q.Impact)),
		}
		if q.ImpactLimited {
			r.ImpactLimited = new(true)
		}
		if q.ImpactState != "" {
			r.ImpactState = new(openapi.DocumentationQualityImpactState(q.ImpactState))
		}
		for j := range q.Impact {
			e := &q.Impact[j]
			r.Impact[j] = openapi.DocumentationImpactEvidence{
				DocumentId: uuid.UUID(e.DocumentID), SourcePath: e.SourcePath, DocumentPath: e.DocumentPath,
				Owner: e.Owner, Check: e.Check, Operation: optional(e.Operation), Anchor: optional(e.Anchor), State: openapi.DocumentationImpactEvidenceState(e.State),
				SourceSha256: optional(e.SourceDigest), DocumentSha256: optional(e.DocumentDigest),
				DocumentUrl: e.DocumentURL, BeforeUrl: e.BeforeURL, AfterUrl: e.AfterURL,
			}
		}
		out[i] = r
	}
	return out
}
