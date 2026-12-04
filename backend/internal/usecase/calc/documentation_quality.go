package calc

import (
	"encoding/hex"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type documentationMeasure struct {
	MetricID, Estimator, Unit string
}

var _documentationMeasures = []documentationMeasure{
	{"D02", "", UnitRatio},
	{"D04", "", UnitRatio},
	{"D08", "count", UnitCount},
	{"D08", "share", UnitRatio},
	{"D09", EstimatorP50, UnitSeconds},
	{"D09", EstimatorP85, UnitSeconds},
	{"D12", "", UnitCount},
	{"D13", "rules", UnitCount},
	{"D13", "affected_documents", UnitCount},
	{"D13", "share", UnitRatio},
	{"D14", "operations", UnitRatio},
	{"D14", "parameters", UnitRatio},
	{"D17", "", UnitRatio},
	{"D18", "", UnitRatio},
}

const (
	_docsQualityMissing  = "documentation_quality_evidence_missing"
	_docsPolicyMissing   = "documentation_policy_not_configured"
	_docsEligibleMissing = "no_eligible_documents"
)

// DocumentationQuality measures one Git root at one known SHA. Callers must supply the inventory
// authorized for the current subject before exposing results or their contributions.
func (*UseCase) DocumentationQuality(inventory *entity.DocumentationInventory, reports []entity.DocsReport, asOf time.Time) []entity.SeriesPoint {
	return measureDocumentationQuality(inventory, reports, asOf, period{})
}

func measureDocumentationQuality(inventory *entity.DocumentationInventory, reports []entity.DocsReport, asOf time.Time, p period) []entity.SeriesPoint {
	points := make([]entity.SeriesPoint, len(_documentationMeasures))
	findPoint := func(id, estimator string) *entity.Point {
		for i := range points {
			if points[i].MetricID == id && points[i].Estimator == estimator {
				return &points[i].Point
			}
		}
		panic("unregistered documentation metric " + id + "/" + estimator)
	}
	for i, m := range _documentationMeasures {
		points[i] = entity.SeriesPoint{
			MetricID: m.MetricID, Estimator: m.Estimator, Unit: m.Unit,
			Point: entity.Point{Start: p.start, End: p.end, State: entity.StateUnknown, ReasonCode: _docsQualityMissing},
		}
	}
	if inventory == nil {
		for i := range points {
			points[i].ReasonCode = _reasonDocsRootMissing
		}
		return points
	}
	visible := make(map[string]*entity.DocumentVersion, len(inventory.Documents))
	for i := range inventory.Documents {
		doc := &inventory.Documents[i]
		if doc.ACLState == "known" && !doc.Restricted {
			visible[doc.Path] = doc
		}
	}
	var markdown, api *entity.DocsReport
	for i := range reports {
		r := &reports[i]
		switch r.Kind {
		case entity.AnalysisDocs:
			markdown = r
		case entity.AnalysisOpenAPI:
			api = r
		}
	}
	basis := markdown
	if basis == nil {
		basis = api
	}
	if basis != nil && basis.Quality != nil {
		docFacts(findPoint, basis, visible, asOf)
	}
	if api != nil && api.Quality != nil {
		apiDescriptions(findPoint, api, visible)
	}
	return points
}

type documentationPointLookup func(id, estimator string) *entity.Point

type qualityTally struct{ n, total, missing int }

func docFacts(point documentationPointLookup, report *entity.DocsReport, visible map[string]*entity.DocumentVersion, asOf time.Time) {
	q := report.Quality
	parsed, profile, review, overdue, orphans, structure := qualityTally{}, qualityTally{}, qualityTally{}, qualityTally{}, qualityTally{}, qualityTally{}
	var checkedRules int
	var ages []float64
	today := asOf.UTC().Truncate(24 * time.Hour)
	for i := range report.Documents {
		entry := &report.Documents[i]
		doc, facts, ok := qualityMember(entry, report, visible)
		if !ok {
			continue
		}
		parsed.add(point("D02", ""), doc, facts.Parsed, facts)
		if facts.LastChangedAt != nil && !facts.LastChangedAt.IsZero() && !facts.LastChangedAt.After(asOf) {
			age := asOf.Sub(*facts.LastChangedAt).Seconds()
			ages = append(ages, age)
			for _, e := range []string{EstimatorP50, EstimatorP85} {
				appendDocFact(point("D09", e), doc, entity.RoleNumerator, age, facts)
			}
		}
		if doc.Format == "markdown" {
			if facts.Parsed {
				profile.add(point("D04", ""), doc, strings.TrimSpace(facts.Type) != "" && strings.TrimSpace(facts.Audience) != "", facts)
			} else {
				profile.missing++
			}
			if facts.NextReviewDue != nil {
				late := today.After(*facts.NextReviewDue)
				overdue.add(point("D08", "share"), doc, late, facts)
				if late {
					appendDocFact(point("D08", "count"), doc, entity.RoleNumerator, 1, facts)
				}
			}
			if q.Structure {
				if facts.Parsed {
					n := len(facts.StructuralRules)
					structure.add(point("D13", "share"), doc, n != 0, facts)
					if n != 0 {
						appendDocFact(point("D13", "rules"), doc, entity.RoleNumerator, float64(n), facts)
						appendDocFact(point("D13", "affected_documents"), doc, entity.RoleNumerator, 1, facts)
					}
					checkedRules += n
				} else {
					structure.missing++
				}
			}
		}
		if q.Navigation && len(report.Documents) == len(q.Documents) && len(visible) >= len(q.Documents) {
			orphans.add(point("D12", ""), doc, !facts.Navigable, facts)
		}
		if q.ReviewConfigured {
			confirmed := facts.Review != nil && !facts.Review.At.After(asOf) && facts.Review.ContentHash == hex.EncodeToString(doc.ContentHash)
			review.add(point("D18", ""), doc, confirmed, facts)
		}
	}
	complete := docsComplete(report) && parsed.total == len(q.Documents)
	parsed.ratio(point("D02", ""), complete)
	for _, spec := range []struct {
		estimator string
		rank      int
	}{{EstimatorP50, 50}, {EstimatorP85, 85}} {
		age := point("D09", spec.estimator)
		if len(ages) == 0 {
			if parsed.total == 0 && complete {
				age.State, age.ReasonCode = entity.StateNotApplicable, _docsEligibleMissing
			}
			continue
		}
		slices.Sort(ages)
		age.N = new(len(ages))
		docsValue(age, percentile(ages, spec.rank))
		qualityPartial(age, complete, parsed.total-len(ages))
	}
	if report.Kind != entity.AnalysisDocs {
		return
	}
	profile.ratio(point("D04", ""), complete)
	overdue.ratio(point("D08", "share"), complete)
	if overdue.total > 0 {
		qualityCount(point("D08", "count"), overdue.n, overdue.total, complete, overdue.missing)
	} else if complete {
		qualityDisabled(point("D08", "count"))
	}
	if q.Navigation && orphans.total == parsed.total && complete {
		qualityCount(point("D12", ""), orphans.n, orphans.total, true, 0)
	} else if !q.Navigation {
		qualityDisabled(point("D12", ""))
	} else {
		point("D12", "").Contributions = nil
	}
	if q.Structure {
		structure.ratio(point("D13", "share"), complete)
		qualityCount(point("D13", "rules"), checkedRules, structure.total, complete, structure.missing)
		qualityCount(point("D13", "affected_documents"), structure.n, structure.total, complete, structure.missing)
	} else {
		for _, e := range []string{"rules", "affected_documents", "share"} {
			qualityDisabled(point("D13", e))
		}
	}
	if q.ReviewConfigured {
		review.ratio(point("D18", ""), complete)
	} else {
		qualityDisabled(point("D18", ""))
	}
	impactPoint(point("D17", ""), report, visible, complete)
}

func qualityMember(entry *entity.DocsReportDocument, report *entity.DocsReport, visible map[string]*entity.DocumentVersion) (*entity.DocumentVersion, envelope.DocsQualityDocument, bool) {
	doc := visible[entry.Path]
	facts, ok := report.Quality.Documents[entry.Path]
	return doc, facts, ok && doc != nil && entry.ID == doc.ID
}

func apiDescriptions(point documentationPointLookup, report *entity.DocsReport, visible map[string]*entity.DocumentVersion) {
	operations, parameters := qualityTally{}, qualityTally{}
	var checked int
	for i := range report.Documents {
		doc, facts, ok := qualityMember(&report.Documents[i], report, visible)
		if !ok || !facts.Parsed || facts.Descriptions == nil {
			continue
		}
		checked++
		d := facts.Descriptions
		operations.n, operations.total = operations.n+d.DescribedOperations, operations.total+d.Operations
		parameters.n, parameters.total = parameters.n+d.DescribedParameters, parameters.total+d.Parameters
		appendDocFact(point("D14", "operations"), doc, entity.RoleDenominator, float64(d.Operations), facts)
		appendDocFact(point("D14", "parameters"), doc, entity.RoleDenominator, float64(d.Parameters), facts)
	}
	complete := docsComplete(report) && checked == len(report.Quality.Documents)
	operations.ratio(point("D14", "operations"), complete)
	parameters.ratio(point("D14", "parameters"), complete)
}

func impactPoint(p *entity.Point, report *entity.DocsReport, visible map[string]*entity.DocumentVersion, complete bool) {
	q := report.Quality
	if q.ImpactState == "not_configured" {
		qualityDisabled(p)
		return
	}
	if q.ImpactState != "compared" {
		if q.ImpactState != "" {
			p.ReasonCode = "documentation_impact_" + q.ImpactState
		}
		return
	}
	type operationCheck struct{ outstanding, unknown bool }
	operations := map[[2]string]operationCheck{}
	var tally qualityTally
	for i := range q.Impact {
		impact := &q.Impact[i]
		doc := visible[impact.DocumentPath]
		if impact.Operation == "" {
			continue // a deliberate code-file link drives the work list; it is not an API operation
		}
		key := [2]string{impact.SourcePath, impact.Operation}
		operation := operations[key]
		if doc == nil || impact.State == "unknown" {
			operation.unknown = true
			operations[key] = operation
			continue
		}
		role := entity.RoleDenominator
		if impact.State != "reviewed" {
			operation.outstanding = true
			role = entity.RoleNumerator
		}
		operations[key] = operation
		c := docsContribution(doc.ID, entity.ObjectDocument, role, num(1), impact)
		c.ItemNo = i + 1
		p.Contributions = append(p.Contributions, c)
	}
	for _, outcome := range operations {
		if outcome.unknown && !outcome.outstanding {
			tally.missing++
			continue
		}
		tally.total++
		if outcome.outstanding {
			tally.n++
		}
	}
	tally.ratio(p, complete)
}

func appendDocFact(p *entity.Point, doc *entity.DocumentVersion, role entity.ContributionRole, value float64, facts envelope.DocsQualityDocument) {
	p.Contributions = append(p.Contributions, docsContribution(doc.ID, entity.ObjectDocument, role, num(value), struct {
		*entity.DocumentVersion
		Quality envelope.DocsQualityDocument `json:"quality"`
	}{doc, facts}))
}

func (t *qualityTally) add(point *entity.Point, doc *entity.DocumentVersion, included bool, facts envelope.DocsQualityDocument) {
	t.total++
	role, value := entity.RoleDenominator, float64(0)
	if included {
		t.n++
		role, value = entity.RoleNumerator, 1
	}
	appendDocFact(point, doc, role, value, facts)
}

func (t qualityTally) ratio(p *entity.Point, complete bool) {
	if t.total == 0 {
		if complete && t.missing == 0 {
			p.State, p.ReasonCode = entity.StateNotApplicable, _docsEligibleMissing
		}
		return
	}
	p.Numerator, p.Denominator = num(float64(t.n)), num(float64(t.total))
	docsValue(p, float64(t.n)/float64(t.total))
	qualityPartial(p, complete, t.missing)
}

func qualityCount(p *entity.Point, n, assessed int, complete bool, missing int) {
	if !complete && assessed == 0 {
		return
	}
	p.N = new(assessed)
	docsValue(p, float64(n))
	qualityPartial(p, complete, missing)
}

func qualityPartial(p *entity.Point, complete bool, missing int) {
	if !complete || missing > 0 {
		p.State, p.ReasonCode, p.MissingCount = entity.StateProvisional, _reasonDocsReportPartial, max(1, missing)
	}
}

func qualityDisabled(p *entity.Point) {
	p.State, p.ReasonCode = entity.StateNotApplicable, _docsPolicyMissing
}
