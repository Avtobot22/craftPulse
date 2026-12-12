package calc

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type reportCollection struct {
	Collection
	Facts
	facts            entity.ReviewFacts
	tracker, reviews string
}

func (c *reportCollection) AreaCollection(context.Context, entity.ID, []entity.ID) ([]entity.AreaCollection, error) {
	return []entity.AreaCollection{{AreaID: c.facts.AreaID, Completeness: c.tracker}}, nil
}

func (c *reportCollection) MRCollection(context.Context, entity.ID, []entity.ID) ([]entity.AreaCollection, error) {
	return []entity.AreaCollection{{AreaID: c.facts.AreaID, Completeness: c.reviews}}, nil
}

func (c *reportCollection) ReviewFacts(context.Context, entity.ID, entity.ID, int64) (entity.ReviewFacts, error) {
	return c.facts, nil
}

func TestTeamReportIndependentCollection(t *testing.T) {
	t.Parallel()
	c := newReviewCase()
	area, org := newID(), newID()
	merged := day(5)
	mr := c.mr(nil, true)
	mr.MergedAt = &merged
	review := event(_eventReview, day(3), &c.human)
	review.MRID = mr.MRID
	src := &reportCollection{facts: entity.ReviewFacts{
		AreaID: area, ReviewsGiven: true, MRs: []entity.MRVersion{mr}, MREvents: []entity.MREvent{review}, ActorKinds: c.kinds,
	}}
	u := New(Deps{Collection: src, Facts: src})
	var hash []byte
	for _, complete := range []bool{false, true} {
		src.tracker, src.reviews = entity.CollectionComplete, "partial"
		if complete {
			src.tracker, src.reviews = src.reviews, src.tracker
		}
		sources, err := u.seriesCollection(t.Context(), org, []entity.ID{area}, entity.MetricSetFlow, entity.ID{})
		require.NoError(t, err)
		in := input{asOf: day(6), window: entity.Window{From: day(1), To: day(6)}}
		in.splitSources(sources)
		require.Len(t, in.collection, 1)
		require.Len(t, in.reviewCollection, 1)
		x := contextOf(&in)
		assert.Equal(t, complete, x.incomplete[area])
		signals, err := u.reportSignals(t.Context(), org, seriesScope{Kind: _scopeRepository, RepositoryID: area}, 1, &in)
		require.NoError(t, err)
		values := reviewToMergePoints(&signals.review, period{day(4), day(6)})
		require.Len(t, values, 2)
		next := signals.hash(nil, day(4), day(6))
		if complete {
			require.NotNil(t, values[0].Value)
			assert.Equal(t, 2*_day, *values[0].Value)
			assert.NotEqual(t, hash, next)
		} else {
			assert.Equal(t, entity.ReasonHistoryIncomplete, values[0].ReasonCode)
			assert.Nil(t, values[0].Value)
		}
		hash = next
	}
}
