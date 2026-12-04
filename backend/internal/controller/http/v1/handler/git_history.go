package handler

import (
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func componentGitHistory(r entity.ComponentGitHistory) openapi.ComponentGitHistory {
	h := r.History
	result := openapi.ComponentGitHistory{
		Language: r.Language, Sha: h.SHA, End: h.End, Partial: h.Partial, Reason: optional(h.Reason), CommitUrl: r.CommitURL,
		Rows: make([]openapi.GitHistoryMeasure, 0, len(h.Rows)), Reverts: make([]openapi.GitHistoryRevert, 0, len(h.Reverts)),
	}
	for _, m := range h.Rows {
		row := openapi.GitHistoryMeasure{Id: m.ID, Measure: m.Measure, Days: m.Days, Value: m.Value, Samples: m.Samples, Missing: m.Missing, Evidence: make([]openapi.GitHistoryEvidence, 0, len(m.Evidence))}
		for _, e := range m.Evidence {
			row.Evidence = append(row.Evidence, openapi.GitHistoryEvidence{Path: e.Path, OtherPath: optional(e.OtherPath), Sha: optional(e.SHA), RelatedSha: optional(e.RelatedSHA), Detail: optional(e.Detail), Value: e.Value})
		}
		result.Rows = append(result.Rows, row)
	}
	for _, v := range h.Reverts {
		result.Reverts = append(result.Reverts, openapi.GitHistoryRevert{Sha: v.SHA, Original: v.Original, Path: v.Path, Fix: optional(v.Fix)})
	}
	return result
}
