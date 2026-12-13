package calc

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestLivePartReuseMatchesFullCalculation(t *testing.T) {
	t.Parallel()
	in := benchInput(50)
	in.groupBy = entity.GroupNone
	cache := map[string]entity.CalcResult{}
	hits := 0
	for _, days := range []int{12, 13, 14, 15, 16, 19, 20, 23, 29, 55, 62, 69, 70, 71, 79, 80, 308} {
		in.asOf = in.window.From.AddDate(0, 0, days)
		pr := prepare(in)
		ps := in.periods()
		full := pr.calculate(ps)
		require.NotEmpty(t, full.Series)
		groups := chunk(ps, _partPoints)
		if in.asOf.Before(in.window.To) {
			groups = splitLivePeriod(groups)
		}
		offset := 0
		for _, group := range groups {
			key := string(pr.partHash(nil, in.window.Step, group[0].start, group[len(group)-1].end))
			result, ok := cache[key]
			if !ok {
				result = pr.calculate(group)
				cache[key] = result
			} else {
				hits++
			}
			require.Len(t, result.Series, len(full.Series))
			for i, s := range full.Series {
				require.Equal(t, s.Points[offset:offset+len(group)], result.Series[i].Points, "day %d, metric %s, reused %t", days, s.MetricID, ok)
			}
			offset += len(group)
		}
		require.Equal(t, len(ps), offset)
	}
	require.Positive(t, hits)
}
