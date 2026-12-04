package calc

import (
	"encoding/json"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type intervalEvidence struct {
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
}

// attachInterval persists the clocks with the contribution. Workflow segments
// are cut to the revision window and cannot recover an earlier cycle start.
func (t *tally) attachInterval(from, to time.Time) {
	if !from.Before(to) {
		return
	}
	raw, _ := json.Marshal(intervalEvidence{From: from, To: to})
	t.contributions[len(t.contributions)-1].Evidence = raw
}

func measuredInterval(row *entity.CohortRow) *entity.WorkflowInterval {
	switch row.MetricID {
	case "T03", "T09", "T08", "T10", "T11", "T12", "T13", "T14", "T15", "T23", "T39":
	default:
		return nil
	}
	if row.ObjectKind != entity.ObjectTask || len(row.Evidence) == 0 {
		return nil
	}
	var interval intervalEvidence
	if err := json.Unmarshal(row.Evidence, &interval); err != nil || interval.From.IsZero() || !interval.From.Before(interval.To) {
		return nil
	}
	return &entity.WorkflowInterval{TaskID: row.ObjectID, From: interval.From, To: interval.To}
}
