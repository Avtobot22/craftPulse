package calc

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestReviewExpansion_ExplicitReviewRoundAndClock(t *testing.T) {
	t.Parallel()
	c := newReviewCase()
	ready := day(1)
	m := reviewMR{version: c.mr(&ready, true), complete: true, reviews: true, kinds: c.kinds}
	m.events = []entity.MREvent{
		event(_eventReview, day(2), &c.human),
		event(_eventHead, day(3), &c.author),
		event(_eventAssigned, day(4), &c.author),
		event(_eventReview, day(5), &c.bot),
		event(_eventApproval, day(6), &c.human),
	}
	m.events[0].ReviewState, m.events[0].HeadSHA = _changesRequested, "old"
	m.events[1].HeadSHA = "new"
	m.events[2].TargetAccountID = &c.human
	m.events[4].HeadSHA = "new"
	in := &reviewInput{mrs: []reviewMR{m}, asOf: day(7), targetSeconds: 86400}
	p := period{start: day(1), end: day(7)}
	assert.Equal(t, new(1.0), timelyReviewPoint(in, p)[0].Value)
	assert.Equal(t, new(1.0), reviewCyclePoint(in, p, "A11")[0].Value)
	assert.Equal(t, new(2*_day), reviewCyclePoint(in, p, "A13")[0].Value)
	assert.Equal(t, new(_day), reviewCyclePoint(in, p, "A14")[0].Value)
	waiting := m.wait(day(5))
	assert.Equal(t, entity.ReviewAwaitingAgain, waiting.Kind)
	require.NotNil(t, waiting.EventID)
	assert.Equal(t, m.events[2].ID, *waiting.EventID)
	assert.Equal(t, int64(_day), waiting.WaitSeconds)
	assert.Equal(t, entity.ReviewResponded, m.wait(day(7)).Kind)
	concentration := reviewConcentration(in, p)[0]
	assert.Equal(t, new(1.0), concentration.Value)
	assert.Equal(t, new(2.0), concentration.Denominator)
	selected := regather(&entity.SeriesPoint{MetricID: "A15", Estimator: _reviewTopOne, Point: concentration}, concentration.Contributions[1:])
	assert.Equal(t, new(1.0), selected.Value)
	assert.Equal(t, new(1.0), selected.Denominator)
	in.asOf = day(2).Add(-time.Second)
	open := timelyReviewPoint(in, period{start: p.start, end: in.asOf})[0]
	assert.Equal(t, entity.StateNotApplicable, open.State)
	assert.Equal(t, 1, open.ExcludedCount)
}

func TestReviewExpansion_DiscussionsOwnershipAndACL(t *testing.T) {
	t.Parallel()
	c := newReviewCase()
	ready := day(1)
	m := reviewMR{version: c.mr(&ready, true), complete: true, reviews: true, kinds: c.kinds}
	m.version.ReviewDiagnostics = &entity.MRReviewDiagnostics{Resolvable: new(6), Unresolved: new(2), Zones: []string{"API", "Payments"}}
	missing := reviewMR{version: c.mr(&ready, true), complete: true, reviews: true, kinds: c.kinds}
	in := &reviewInput{mrs: []reviewMR{m, missing}, asOf: day(7)}
	p := period{start: day(1), end: day(7)}
	discussions := unresolvedDiscussionPoint(in, p)[0]
	assert.Equal(t, entity.StateProvisional, discussions.State)
	assert.InDelta(t, 2.0/6, *discussions.Value, 0.00001)
	assert.Equal(t, entity.StateNotEvaluated, unresolvedDiscussionPoint(in, period{start: day(1), end: day(6)})[0].State)
	series := in.ownershipSeries([]period{p})
	var found int
	for _, s := range series {
		if s.Estimator == _ownershipQueue+":"+ownershipKey("API") {
			found++
			require.Len(t, s.Points[0].Contributions, 1)
			assert.Equal(t, "API", decodeMetricEvidence(s.Points[0].Contributions[0].Evidence).Zone)
			assert.Equal(t, new(1.0), s.Points[0].Value)
		}
	}
	assert.Equal(t, 1, found)
}

func TestReviewExpansion_ClosedMRsShareDistinctReviewersAcrossZone(t *testing.T) {
	t.Parallel()
	c := newReviewCase()
	active, closed, during := day(1), day(4), day(2)
	outside := idOf("another reviewer in Payments")
	c.kinds[outside] = entity.PersonHuman
	withReview := func(reviewer entity.ID) reviewMR {
		v := c.mr(&active, true)
		v.State, v.ClosedAt = "closed", &closed
		v.ReviewDiagnostics = &entity.MRReviewDiagnostics{
			Zones: []string{"Payments"}, OwnershipFrom: &active,
			Owners: map[string][]entity.ID{"Payments": {c.human}},
		}
		return reviewMR{version: v, events: []entity.MREvent{
			event(_eventReview, during, &reviewer), event(_eventApproval, during.Add(time.Minute), &reviewer),
		}, reviews: true, complete: true, kinds: c.kinds}
	}
	first, second := withReview(c.human), withReview(outside)
	unknown := withReview(c.human)
	unknown.version.ReviewDiagnostics = nil
	in := &reviewInput{mrs: []reviewMR{first, second, unknown}, asOf: day(7)}
	p := period{start: active, end: day(5)}
	zone := ownershipKey("Payments")
	series := in.periodicOwnershipSeries([]period{p})
	get := func(est string) entity.Point {
		t.Helper()
		for _, s := range series {
			if s.Estimator == est {
				return s.Points[0]
			}
		}
		t.Fatalf("no ownership metric %q", est)
		return entity.Point{}
	}
	all := get(_ownershipReviewers + ":" + zone)
	assert.Equal(t, new(2.0), all.Value, "two distinct reviewers contribute across two closed MRs")
	assert.Equal(t, new(2), all.N)
	external := get(_ownershipOutside + ":" + zone)
	assert.Equal(t, new(1.0), external.Value)
	assert.Equal(t, entity.StateUnknown, get(_ownershipReviewers+":"+ownershipKey(_ownershipUnknown)).State)
	var visible []entity.Contribution
	for _, row := range all.Contributions {
		if row.ObjectID == first.version.MRID {
			visible = append(visible, row)
		}
	}
	visiblePoint := regather(&entity.SeriesPoint{MetricID: "A16", Estimator: _ownershipReviewers + ":" + zone, Point: all}, visible)
	assert.Equal(t, new(1.0), visiblePoint.Value)
	assert.Equal(t, _ownershipReviewerLow, visiblePoint.ReasonCode)
}
