package calc

import (
	"encoding/hex"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestDocumentationQualityUsesVisibleExactRevision(t *testing.T) {
	now := time.Date(2026, 4, 20, 0, 0, 0, 0, time.UTC)
	first := entity.DocumentVersion{ID: entity.ID(uuid.New()), Path: "docs/start.md", ACLState: "known", Format: "markdown", ContentHash: []byte("new")}
	second := entity.DocumentVersion{ID: entity.ID(uuid.New()), Path: "docs/deploy.md", ACLState: "known", Format: "markdown", ContentHash: []byte("current")}
	q := &envelope.DocsQuality{
		Navigation: true, Structure: true, ReviewConfigured: true, ImpactState: "compared",
		Documents: map[string]envelope.DocsQualityDocument{
			first.Path: {
				Parsed: true, Type: "runbook", Audience: "operators", Navigable: true, LastChangedAt: new(now.AddDate(0, 0, -30)), NextReviewDue: new(now.AddDate(0, 0, -1)),
				Review: &envelope.DocsContentReview{At: now.AddDate(0, 0, -1), ContentHash: hex.EncodeToString([]byte("old"))},
			},
			second.Path: {
				Parsed: true, StructuralRules: []string{"missing-initial-h1"}, LastChangedAt: new(now.AddDate(0, 0, -2)),
				Review: &envelope.DocsContentReview{At: now.AddDate(0, 0, -1), ContentHash: hex.EncodeToString(second.ContentHash)},
			},
		}, Impact: []envelope.DocsImpact{
			{SourcePath: "docs/v1.yaml", DocumentPath: first.Path, Operation: "GET /v1", State: "needs_review"},
			{SourcePath: "docs/v1.yaml", DocumentPath: second.Path, Operation: "GET /v1", State: "reviewed"},
			{SourcePath: "api.go", DocumentPath: first.Path, State: "needs_review"},
		},
	}
	inv := &entity.DocumentationInventory{Documents: []entity.DocumentVersion{first, second}}
	reports := []entity.DocsReport{{Kind: entity.AnalysisDocs, Completeness: "complete", DocsReportFacts: entity.DocsReportFacts{
		Quality: q, Documents: []entity.DocsReportDocument{{DocumentVersion: first}, {DocumentVersion: second}},
	}}}
	u := &UseCase{}
	points := u.DocumentationQuality(inv, reports, now)
	find := func(points []entity.SeriesPoint, id, est string) *entity.SeriesPoint {
		t.Helper()
		for i := range points {
			if points[i].MetricID == id && points[i].Estimator == est {
				return &points[i]
			}
		}
		t.Fatalf("no %s/%s", id, est)
		return nil
	}
	for _, tc := range []struct {
		id, est string
		v       float64
	}{
		{"D04", "", .5},
		{"D08", "share", 1},
		{"D09", "p50", 2 * 86400},
		{"D09", "p85", 30 * 86400},
		{"D12", "", 1},
		{"D13", "share", .5},
		{"D17", "", 1},
		{"D18", "", .5},
	} {
		p := find(points, tc.id, tc.est)
		require.NotNil(t, p.Value, "%s/%s", tc.id, tc.est)
		assert.Equal(t, tc.v, *p.Value, "%s/%s", tc.id, tc.est)
	}
	assert.Equal(t, 1.0, *find(points, "D17", "").Denominator)
	inv.Documents[1].Restricted = true
	limited := u.DocumentationQuality(inv, reports, now)
	assert.Equal(t, entity.StateUnknown, find(limited, "D12", "").State)
	assert.Empty(t, find(limited, "D12", "").Contributions)
	assert.Equal(t, entity.StateProvisional, find(limited, "D09", "p50").State)
	assert.Len(t, find(limited, "D17", "").Contributions, 1)
}
