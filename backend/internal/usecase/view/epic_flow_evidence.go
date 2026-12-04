package view

import (
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func epicLaterTime(a, b *time.Time) *time.Time {
	if a == nil || b != nil && b.After(*a) {
		return b
	}
	return a
}

func epicEarlierTime(a, b *time.Time) *time.Time {
	if a == nil || b != nil && b.Before(*a) {
		return b
	}
	return a
}

func epicIntersectEvidence(a, b *entity.Period) entity.Period {
	var out entity.Period
	if a != nil {
		out = *a
	}
	if b != nil {
		out.From = epicLaterTime(out.From, b.From)
		out.To = epicEarlierTime(out.To, b.To)
	}
	return out
}

// The archive covers the state immediately before its end. At the end itself,
// no state following a change can be propagated from the archive.
func epicEvidenceAt(p entity.Period, at time.Time, after bool) bool {
	return (p.From == nil || !at.Before(*p.From)) &&
		(p.To == nil || at.Before(*p.To) || !after && at.Equal(*p.To))
}

func epicEvidenceCovers(p entity.Period, from, to time.Time) bool {
	return epicEvidenceAt(p, from, false) && epicEvidenceAt(p, to, false)
}
