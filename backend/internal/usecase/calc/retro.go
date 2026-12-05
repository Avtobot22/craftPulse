package calc

import (
	"context"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// RetroCompare measures two ready-MR cohorts at the same knowledge cut and with the
// same amount of time to receive a first qualifying response.
func (u *UseCase) RetroCompare(ctx context.Context, scope entity.Scope, org, area entity.ID, seq int64, baseline, followUp entity.RetroPeriod, now time.Time) (entity.RetroComparison, error) {
	facts, err := u.d.Facts.MRReviewFactsAt(ctx, scope, org, area, seq)
	if err != nil {
		return entity.RetroComparison{}, err
	}
	var collection []entity.AreaCollection
	if u.d.Collection != nil {
		collection, err = u.d.Collection.MRCollection(ctx, org, []entity.ID{area})
		if err != nil {
			return entity.RetroComparison{}, err
		}
	}
	return retroComparison(&facts, collection, seq, baseline, followUp, now), nil
}

func retroComparison(facts *entity.ReviewFacts, collection []entity.AreaCollection, seq int64, baseline, followUp entity.RetroPeriod, now time.Time) entity.RetroComparison {
	mrs := reviewInputOf([]entity.ReviewFacts{*facts}, nil)
	out := entity.RetroComparison{
		Method: "first_human_response_v1", ResponseKind: "review", ObservationSeconds: int64(entity.RetroObservation / time.Second),
		KnowledgeSequence: seq, MeasuredAt: now, ObservationEndsAt: followUp.To.Add(entity.RetroObservation),
		Baseline: retroReviewSample(mrs, baseline, now, retroHistoryCovers(collection, baseline, now)),
		FollowUp: retroReviewSample(mrs, followUp, now, retroHistoryCovers(collection, followUp, now)),
	}
	if !facts.ReviewsGiven {
		out.ResponseKind = "external_comment"
	}
	out.LowSample = out.Baseline.Responded < _lowSample || out.FollowUp.Responded < _lowSample
	if !now.Before(out.ObservationEndsAt) {
		out.ResponseRateDelta = retroDelta(out.Baseline.ResponseRate, out.FollowUp.ResponseRate)
		out.MedianSecondsDelta = retroDelta(out.Baseline.MedianSeconds, out.FollowUp.MedianSeconds)
	}
	return out
}

func retroHistoryCovers(collection []entity.AreaCollection, p entity.RetroPeriod, now time.Time) bool {
	through := p.To.Add(entity.RetroObservation)
	if now.Before(through) {
		through = now
	}
	return slices.ContainsFunc(collection, func(c entity.AreaCollection) bool {
		return c.Completeness == entity.CollectionComplete &&
			(c.HistoryFrom == nil || !p.From.Before(*c.HistoryFrom)) &&
			(c.LastSuccessAt != nil && !c.LastSuccessAt.Before(through) || c.Watermark != nil && !c.Watermark.Before(through))
	})
}

func retroReviewSample(mrs []reviewMR, p entity.RetroPeriod, now time.Time, historyComplete bool) entity.RetroSample {
	out := entity.RetroSample{HistoryIncomplete: !historyComplete}
	durations := make([]float64, 0)
	for i := range mrs {
		m := &mrs[i]
		start, fallback := readyOf(&m.version, m.events)
		if start.IsZero() || start.Before(p.From) || !start.Before(p.To) || start.After(now) || (fallback && m.version.Draft) {
			continue
		}
		out.Eligible++
		switch {
		case now.Before(start.Add(entity.RetroObservation)):
			out.Pending++
		case fallback || m.version.AuthorAccountID == nil:
			out.Missing++
		default:
			wait, known := retroWait(m, start, historyComplete)
			switch {
			case !known:
				out.Missing++
			case wait != nil:
				durations = append(durations, *wait)
				out.Responded++
				out.Measured++
			default:
				out.Measured++
			}
		}
	}
	if len(durations) > 0 {
		slices.Sort(durations)
		mid := len(durations) / 2
		median := durations[mid]
		if len(durations)%2 == 0 {
			median = (median + durations[mid-1]) / 2
		}
		out.MedianSeconds = &median
	}
	switch {
	case now.Before(p.To.Add(entity.RetroObservation)):
		out.Coverage = "pending"
	case out.Measured == 0:
		out.Coverage = "missing"
	case !historyComplete || out.Missing > 0:
		out.Coverage = "partial"
	default:
		out.Coverage = "available"
	}
	if historyComplete && out.Measured > 0 {
		rate := float64(out.Responded) / float64(out.Measured)
		out.ResponseRate = &rate
	}
	return out
}

func retroWait(m *reviewMR, start time.Time, historyComplete bool) (*float64, bool) {
	stop := start.Add(entity.RetroObservation)
	for _, end := range []*time.Time{m.version.ClosedAt, m.version.MergedAt} {
		if end != nil && end.Before(stop) {
			stop = *end
		}
	}
	for i := range m.events {
		e := &m.events[i]
		if e.Kind == _eventDraft && e.EventTime.After(start) && e.EventTime.Before(stop) {
			stop = e.EventTime
			break
		}
	}
	if stop.Before(start) {
		return nil, false
	}
	response := firstResponse(&m.version, m.events, m.kinds, m.reviews, start, stop)
	if response != nil {
		stop = response.EventTime
	}
	for i := range m.events {
		e := &m.events[i]
		if e.EventTime.Before(start) || e.EventTime.After(stop) || !responds(e.Kind, m.reviews) {
			continue
		}
		if e.ActorAccountID == nil {
			return nil, false
		}
		if *e.ActorAccountID != *m.version.AuthorAccountID && (m.kinds[*e.ActorAccountID] == "" || m.kinds[*e.ActorAccountID] == entity.PersonUnknown) {
			return nil, false
		}
	}
	if response == nil {
		return nil, historyComplete
	}
	duration := float64(seconds(start, response.EventTime))
	return &duration, true
}

func retroDelta(baseline, followUp *float64) *float64 {
	if baseline == nil || followUp == nil {
		return nil
	}
	return new(*followUp - *baseline)
}
