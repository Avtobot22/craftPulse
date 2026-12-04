package calc

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestFindingLifecycleSeparatesComparabilityAndHumanDecisions(t *testing.T) {
	now := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	day := func(n int) time.Time { return now.AddDate(0, 0, n) }
	code := entity.FindingDetail{FindingIdentity: entity.FindingIdentity{ID: entity.ID(uuid.New()), Kind: entity.FindingCode, FirstSeenAt: day(-20)}, State: entity.FindingOpen}
	security := entity.FindingDetail{FindingIdentity: entity.FindingIdentity{ID: entity.ID(uuid.New()), Kind: entity.FindingSecurity, FirstSeenAt: day(-20)}, State: entity.FindingOpen}
	security.Observation.NativeSeverity = "high"
	gap := entity.FindingDetail{FindingIdentity: entity.FindingIdentity{ID: entity.ID(uuid.New()), Kind: entity.FindingSecurity, FirstSeenAt: day(-20)}, State: entity.FindingOpen}
	gap.Observation.NativeSeverity = "high"
	sample := func(n int, sha, profile string, present, observable bool) entity.FindingHistorySample {
		return entity.FindingHistorySample{At: day(n), SHA: strings.Repeat(sha, 40), Provenance: profile, Present: present, Observable: observable}
	}
	history := map[entity.ID]entity.FindingHistory{
		code.ID: {Samples: []entity.FindingHistorySample{
			sample(-21, "a", "original", false, true), sample(-20, "b", "original", true, true),
			sample(-16, "b", "original", true, true), sample(-12, "c", "original", false, true),
			sample(-4, "d", "original", true, true),
		}},
		security.ID: {Samples: []entity.FindingHistorySample{
			sample(-20, "b", "original", true, true), sample(-12, "c", "original", false, true),
			sample(-4, "d", "original", true, true),
		}, Decisions: []entity.FindingHumanDecision{
			{At: day(-18), Kind: entity.ExceptionFalsePositive},
			{At: day(-14), Kind: entity.FindingHumanConfirmed, Approved: true},
		}},
		gap.ID: {Samples: []entity.FindingHistorySample{
			sample(-20, "b", "original", true, true), sample(-14, "c", "original", false, false),
			sample(-12, "c", "other", false, true), sample(-4, "d", "original", true, true),
		}},
	}
	window := entity.Window{From: day(-30), To: now}
	u := &UseCase{}
	measurements := u.FindingLifecycle([]entity.FindingDetail{code, security, gap}, history, window).Metrics
	get := func(id, estimator, group string) entity.ScopedMetric {
		t.Helper()
		for _, m := range measurements {
			if m.MetricID == id && m.Estimator == estimator && m.Group == group {
				return m
			}
		}
		t.Fatalf("no %s/%s/%s", id, estimator, group)
		return entity.ScopedMetric{}
	}
	for _, test := range []struct {
		id, estimator, group string
		want                 float64
	}{
		{"C24", "oldest", "", 20 * 86400},
		{"C25", "net", "", 1},
		{"C25", "new", "", 2},
		{"C25", "resolved", "", 1},
		{"S31", "p90", "security/high", 20 * 86400},
		{"S32", "p85", "", 8 * 86400},
		{"S33", "p50", "", 2 * 86400},
		{"S36", "", "", 1},
		{"S37", "confirmed", "", 1},
		{"S37", "false_positive", "", 0},
	} {
		p := get(test.id, test.estimator, test.group)
		require.NotNil(t, p.Value, "%s/%s", test.id, test.estimator)
		assert.Equal(t, test.want, *p.Value, "%s/%s", test.id, test.estimator)
	}
	assert.Equal(t, entity.StateProvisional, get("S36", "", "").State)
	for _, p := range u.FindingLifecycle([]entity.FindingDetail{code}, history, window).Metrics {
		assert.True(t, strings.HasPrefix(p.MetricID, "C"))
		for _, source := range p.Evidence {
			assert.Equal(t, code.ID, source.ID)
		}
	}
}
