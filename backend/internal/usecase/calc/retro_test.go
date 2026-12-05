package calc

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestRetroComparison_HorizonAndCoverage(t *testing.T) {
	t.Parallel()
	from := time.Date(2026, 8, 1, 0, 0, 0, 0, time.UTC)
	baseline := entity.RetroPeriod{From: from, To: from.Add(3 * 24 * time.Hour)}
	follow := entity.RetroPeriod{From: baseline.To, To: baseline.To.Add(3 * 24 * time.Hour)}
	finish := follow.To.Add(entity.RetroObservation)
	author, human, bot, unknown := entity.ID{1}, entity.ID{2}, entity.ID{3}, entity.ID{4}
	facts := entity.ReviewFacts{
		ReviewsGiven: true, ActorKinds: map[entity.ID]entity.PersonKind{author: entity.PersonHuman, human: entity.PersonHuman, bot: entity.PersonBot},
	}
	add := func(id byte, start time.Time, fallback bool) entity.ID {
		mr := entity.ID{id}
		v := entity.MRVersion{MRID: mr, OpenedAt: start, ReadyAt: &start, AuthorAccountID: &author}
		if fallback {
			v.ReadyAt = nil
		}
		facts.MRs = append(facts.MRs, v)
		return mr
	}
	event := func(id entity.ID, who *entity.ID, kind string, at time.Time) {
		facts.MREvents = append(facts.MREvents, entity.MREvent{MRID: id, ActorAccountID: who, Kind: kind, EventTime: at})
	}

	first := add(11, baseline.From, false)
	event(first, &bot, "review", baseline.From.Add(time.Hour))
	event(first, &author, "approval", baseline.From.Add(2*time.Hour))
	event(first, &human, "comment", baseline.From.Add(3*time.Hour))
	event(first, &human, "review", baseline.From.Add(8*time.Hour))
	late := add(12, baseline.From, false)
	event(late, &human, "review", baseline.From.Add(entity.RetroObservation+time.Second))
	add(13, baseline.From, true)
	second := add(14, follow.From, false) // The shared boundary belongs to follow-up only.
	event(second, &human, "review", follow.From.Add(4*time.Hour))
	uncertain := add(15, follow.From, false)
	event(uncertain, &unknown, "review", follow.From.Add(time.Hour))
	event(uncertain, &human, "review", follow.From.Add(2*time.Hour))
	add(16, follow.To, false) // The upper bound is exclusive.

	collection := []entity.AreaCollection{{Completeness: entity.CollectionComplete, HistoryFrom: &baseline.From, LastSuccessAt: &finish}}
	pending := retroComparison(&facts, collection, 1, baseline, follow, finish.Add(-time.Second))
	assert.Equal(t, "pending", pending.FollowUp.Coverage)
	assert.Nil(t, pending.ResponseRateDelta)
	assert.Nil(t, pending.MedianSecondsDelta)

	result := retroComparison(&facts, collection, 1, baseline, follow, finish)
	assert.True(t, result.LowSample)
	assert.Equal(t, "partial", result.Baseline.Coverage)
	assert.Equal(t, "partial", result.FollowUp.Coverage)
	assert.Equal(t, 3, result.Baseline.Eligible)
	assert.Equal(t, 2, result.Baseline.Measured)
	assert.Equal(t, 1, result.Baseline.Missing)
	assert.Equal(t, 2, result.FollowUp.Eligible)
	assert.Equal(t, 1, result.FollowUp.Measured)
	require.NotNil(t, result.ResponseRateDelta)
	assert.Equal(t, 0.5, *result.ResponseRateDelta)
	require.NotNil(t, result.MedianSecondsDelta)
	assert.Equal(t, -14400.0, *result.MedianSecondsDelta)

	incomplete := retroComparison(&facts, nil, 1, baseline, follow, finish)
	assert.Nil(t, incomplete.ResponseRateDelta)
	assert.True(t, incomplete.FollowUp.HistoryIncomplete)
	assert.Equal(t, 1, incomplete.Baseline.Measured)
	assert.Equal(t, 2, incomplete.Baseline.Missing)
	assert.Equal(t, result.MedianSecondsDelta, incomplete.MedianSecondsDelta)
}
