package handler

import (
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func reviewImpact(s *entity.SummaryRead) []openapi.ReviewImpact {
	rows := s.ReviewImpact()
	out := make([]openapi.ReviewImpact, 0, len(rows))
	for _, r := range rows {
		row := openapi.ReviewImpact{AnalysisKind: openapi.AnalysisKind(r.AnalysisKind), Expected: r.Expected, Complete: r.Complete, Comparable: r.Comparable, Introduced: r.Introduced, Resolved: r.Resolved, Persisting: r.Persisting, Accepted: r.Accepted, Reasons: r.Reasons}
		if r.Reused > 0 {
			row.Reused = &r.Reused
		}
		out = append(out, row)
	}
	return out
}
