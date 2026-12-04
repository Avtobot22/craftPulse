package normalize

import (
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func parseGitHistory(raw string, in parseInput, files map[string]bool) (*entity.GitHistory, error) {
	var h entity.GitHistory
	bad := errors.New("invalid Git history or source revision")
	if len(raw) > 1<<20 || json.Unmarshal([]byte(raw), &h) != nil || !entity.ValidGitSHA(h.SHA) || h.SHA != in.sha || h.End <= 0 || h.End > 253402300799 ||
		len(h.Rows) > 40 || len(h.Reverts) > 30 || h.Rows == nil || h.Reverts == nil {
		return nil, bad
	}
	if h.Partial {
		if len(h.Rows) > 0 || len(h.Reverts) > 0 || !slices.Contains([]string{"shallow_history", "history_limit", "history_unavailable"}, h.Reason) {
			return nil, bad
		}
	} else if h.Reason != "" || len(h.Rows) == 0 {
		return nil, bad
	}
	seen := map[string]bool{}
	for i := range h.Rows {
		m := &h.Rows[i]
		key := m.ID + "/" + m.Measure + "/" + strconv.Itoa(m.Days)
		if !entity.ValidHistoryMeasure(m.ID, m.Measure) || (m.Days != 30 && m.Days != 90) || seen[key] || m.Samples < 0 || m.Missing < 0 || (m.Value != nil && *m.Value < 0) || len(m.Evidence) > 12 {
			return nil, bad
		}
		if m.Value != nil && (m.ID == "A04" || m.ID == "A17" || m.ID == "C19" || m.ID == "C23") && *m.Value > 1 {
			return nil, bad
		}
		seen[key] = true
		for j := range m.Evidence {
			e := &m.Evidence[j]
			if !files[e.Path] || (e.OtherPath != "" && !files[e.OtherPath]) || (e.SHA != "" && !entity.ValidGitSHA(e.SHA)) ||
				(e.RelatedSHA != "" && !entity.ValidGitSHA(e.RelatedSHA)) || len(e.Detail) > 120 || strings.ContainsAny(e.Detail, "\x00\r\n") || (e.Value != nil && *e.Value < 0) {
				return nil, bad
			}
		}
	}
	for _, r := range h.Reverts {
		if !entity.ValidGitSHA(r.SHA) || !entity.ValidGitSHA(r.Original) || !files[r.Path] || (r.Fix != "" && !entity.ValidGitSHA(r.Fix)) {
			return nil, bad
		}
	}
	return &h, nil
}
