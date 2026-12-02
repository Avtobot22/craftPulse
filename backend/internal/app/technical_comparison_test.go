package app

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTechnicalComparison_ReportsAndPermissions(t *testing.T) {
	t.Parallel()
	e := newIdentityEnv(t)
	project := uuid.UUID(e.project)
	plain := e.exceptionActor(t, "comparison-lead", []roleInput{{Role: "tech_lead", ProjectID: &project}})
	security := e.exceptionActor(t, "comparison-security", []roleInput{{Role: "tech_lead", ProjectID: &project}, {Role: "security_access", ProjectID: &project}})
	// The fixtures are package imports and do not have a live GitLab source.
	_, err := e.owner.Exec(t.Context(), "DELETE FROM connect.connection_scope WHERE organization_id=$1 AND area_id=$2", uuid.UUID(e.orgID), e.areas["42"])
	require.NoError(t, err)
	dir := t.TempDir()
	gitDiffCommand(t, dir, "init", "--quiet")
	base := diffCommit(t, dir, "example.go", "package fixture\n// base\n")
	head := diffCommit(t, dir, "example.go", "package fixture\n// head\n")
	other := diffCommit(t, dir, "example.go", "package fixture\n// other\n")
	call := func(user *browser, component uuid.UUID, from, to, kind string) openapi.TechnicalComparison {
		t.Helper()
		r := e.call(t, user, "", http.MethodGet, technicalComparisonURL(component, from, to, kind), nil, nil)
		require.Equal(t, http.StatusOK, r.Code, r.Body.String())
		return decode[openapi.TechnicalComparison](t, r)
	}
	baseReceipt := e.submit(t, e.codeReport(t, base, "feature", "8101", sarifOf(hit{rule: "old", path: "example.go", line: 2})))
	baseIDs := e.identities(t, baseReceipt)
	require.Len(t, baseIDs, 1)
	known := entity.ID(baseIDs[0].identity)
	state, err := e.identifier.CurrentFindingState(t.Context(), e.orgID, entity.ID(e.goComponent), known, entity.AnalysisCode)
	require.NoError(t, err)
	assert.Equal(t, entity.FindingNewlyObserved, state)
	missing := call(plain, e.goComponent, base, head, entity.AnalysisCode)
	assert.False(t, missing.Comparable)
	assert.Nil(t, missing.Head.ReportId)
	assert.Contains(t, missing.IncomparableReasons, openapi.TechnicalComparisonIncomparableReasonsHeadScanMissing)

	headReceipt := e.submit(t, e.codeReport(t, head, "feature", "8102", sarifOf(hit{rule: "new", path: "example.go", line: 2})))
	headIDs := e.identities(t, headReceipt)
	require.Len(t, headIDs, 1)
	result := call(plain, e.goComponent, base, head, entity.AnalysisCode)
	assert.True(t, result.Comparable, "%+v", result)
	assert.False(t, result.AccessLimited)
	require.Len(t, result.Factors, 1)
	assert.Equal(t, new(1), result.Factors[0].NewCount)
	assert.Equal(t, new(1), result.Factors[0].ResolvedCount)
	assert.ElementsMatch(t, []uuid.UUID{baseIDs[0].identity, headIDs[0].identity}, result.Factors[0].FindingIds)
	resolvedCard := e.call(t, plain, "", http.MethodGet, "/api/v1/findings/"+baseIDs[0].identity.String(), nil, nil)
	require.Equal(t, http.StatusOK, resolvedCard.Code, resolvedCard.Body.String())
	card := decode[openapi.FindingDetail](t, resolvedCard)
	assert.Equal(t, baseIDs[0].identity, card.Id)
	assert.Equal(t, &e.goComponent, card.ComponentId)
	assert.Equal(t, &base, card.Report.Sha)
	assert.Equal(t, "old", card.RuleId)
	assert.Equal(t, openapi.FindingStateResolved, card.State)
	state, err = e.identifier.CurrentFindingState(t.Context(), e.orgID, entity.ID(e.goComponent), known, entity.AnalysisCode)
	require.NoError(t, err)
	assert.Equal(t, entity.FindingResolved, state)

	e.submit(t, e.codeReport(t, other, "feature", "8199", sarifOf(hit{rule: "old", path: "example.go", line: 2}), "partial", "partial"))
	partial := call(plain, e.goComponent, head, other, entity.AnalysisCode)
	assert.False(t, partial.Comparable)
	assert.Contains(t, partial.IncomparableReasons, openapi.TechnicalComparisonIncomparableReasonsScanIncomplete)
	state, err = e.identifier.CurrentFindingState(t.Context(), e.orgID, entity.ID(e.goComponent), known, entity.AnalysisCode)
	require.NoError(t, err)
	assert.Equal(t, entity.FindingResolved, state, "an incomplete observation does not reopen a finding")
	mr, err := e.identifier.CompareMergeRequestReports(t.Context(), e.orgID, entity.TechnicalComparisonQuery{
		ComponentID: entity.ID(e.goComponent), BaseSHA: other, HeadSHA: head, Kind: entity.AnalysisCode,
	}, "go", "go-default")
	require.NoError(t, err)
	assert.Contains(t, mr.IncomparableReasons, "base_scan_missing")
	assert.Nil(t, mr.Base.ReportID)
	assert.NotNil(t, mr.Head.ReportID)

	spec := reportSpec{
		name: "rules.sarif", kind: entity.AnalysisCode, format: "sarif", producer: "opengrep", version: "1.33.1", rulesHash: strings.Repeat("a", 64),
		ci: gitlabCI("58103", "8103"), component: &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"},
		content: sarifOf(), exit: "success", completeness: "complete",
	}
	e.submit(t, reportPackageOf(t, _checksInstance, other, spec))
	rules := call(plain, e.goComponent, head, other, entity.AnalysisCode)
	assert.False(t, rules.Comparable)
	assert.Contains(t, rules.IncomparableReasons, openapi.TechnicalComparisonIncomparableReasonsRulesChanged)
	assert.Contains(t, factorNames(&rules), openapi.TechnicalComparisonFactorsFactorRulesChanged)
	for _, f := range rules.Factors {
		assert.Nil(t, f.NewCount)
		assert.Nil(t, f.ResolvedCount)
		assert.Empty(t, f.FindingIds)
	}
	state, err = e.identifier.CurrentFindingState(t.Context(), e.orgID, entity.ID(e.goComponent), known, entity.AnalysisCode)
	require.NoError(t, err)
	assert.Equal(t, entity.FindingResolved, state, "a report under different rules does not replace the last comparable state")

	sca := reportSpec{
		name: "packages.json", kind: entity.AnalysisSCA, format: "trivy_json", formatVersion: "2", producer: "trivy", version: "0.70.0", profileID: "trivy-default",
		component: &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"},
		ci:        gitlabCI("58104", "8104"), dbVersion: "db-1", exit: "success", completeness: "complete",
		content: []byte(`{"SchemaVersion":2,"Results":[]}`),
	}
	e.submit(t, reportPackageOf(t, _checksInstance, head, sca))
	sca.ci, sca.dbVersion, sca.exit = gitlabCI("58105", "8105"), "db-2", "findings"
	sca.content = reportFixture(t, "trivy-sca.json")
	securityReceipt := e.submit(t, reportPackageOf(t, _checksInstance, head, sca))
	secureResult := call(security, e.goComponent, head, head, entity.AnalysisSCA)
	require.Len(t, secureResult.Factors, 1, "%+v", secureResult)
	assert.Equal(t, openapi.TechnicalComparisonFactorsFactorDbChanged, secureResult.Factors[0].Factor)
	assert.NotEmpty(t, e.identities(t, securityReceipt))
	require.NotEmpty(t, secureResult.Factors[0].FindingIds)
	securityPath := "/api/v1/findings/" + secureResult.Factors[0].FindingIds[0].String()
	assert.Equal(t, http.StatusNotFound, e.call(t, plain, "", http.MethodGet, securityPath, nil, nil).Code)
	secureCard := e.call(t, security, "", http.MethodGet, securityPath, nil, nil)
	require.Equal(t, http.StatusOK, secureCard.Code, secureCard.Body.String())
	assert.Equal(t, openapi.FindingKindDependency, decode[openapi.FindingDetail](t, secureCard).FindingKind)
	assert.False(t, secureResult.Comparable)
	assert.Nil(t, secureResult.Factors[0].NewCount)
	assert.NotEqual(t, secureResult.Base.ReportId, secureResult.Head.ReportId)
	sca.ci, sca.exit, sca.content = gitlabCI("58106", "8106"), "success", []byte(`{"SchemaVersion":2,"Results":[]}`)
	e.submit(t, reportPackageOf(t, _checksInstance, other, sca))
	resolved := call(security, e.goComponent, head, other, entity.AnalysisSCA)
	assert.True(t, resolved.Comparable, "%+v", resolved)
	require.Len(t, resolved.Factors, 1)
	assert.Equal(t, new(len(secureResult.Factors[0].FindingIds)), resolved.Factors[0].ResolvedCount)
	assert.ElementsMatch(t, secureResult.Factors[0].FindingIds, resolved.Factors[0].FindingIds)

	masked := call(plain, e.goComponent, head, head, entity.AnalysisSCA)
	assert.True(t, masked.AccessLimited)
	assert.Empty(t, masked.Factors)
	assert.Nil(t, masked.Base.ReportId)
	assert.Nil(t, masked.Head.ReportId)
	require.Len(t, masked.AccessNotes, 1)
	assert.Equal(t, openapi.AccessNoteCode(entity.NoteRestricted), masked.AccessNotes[0].Code)
	assert.Equal(t, http.StatusNotFound, e.call(t, plain, "", http.MethodGet,
		technicalComparisonURL(e.otherComponent, base, head, entity.AnalysisCode), nil, nil).Code)
	assert.Equal(t, http.StatusBadRequest, e.call(t, plain, "", http.MethodGet,
		technicalComparisonURL(e.goComponent, "invalid", head, entity.AnalysisCode), nil, nil).Code)
}

func technicalComparisonURL(component uuid.UUID, base, head, kind string) string {
	q := url.Values{"component_id": {component.String()}, "base_sha": {base}, "head_sha": {head}, "analysis_kind": {kind}}
	return "/api/v1/technical-comparisons?" + q.Encode()
}

func factorNames(c *openapi.TechnicalComparison) []openapi.TechnicalComparisonFactorsFactor {
	out := make([]openapi.TechnicalComparisonFactorsFactor, len(c.Factors))
	for i := range c.Factors {
		out[i] = c.Factors[i].Factor
	}
	return out
}

func TestTechnicalComparison_DocumentationFindingsIgnoreInventory(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		kind, producer, path string
	}{
		{entity.AnalysisDocs, "craftpulse-docs", "services/billing/README.md"},
		{entity.AnalysisOpenAPI, "spectral", "services/billing/refunds.openapi.yaml"},
	} {
		t.Run(tt.kind, func(t *testing.T) {
			e := newIdentityEnv(t)
			project := uuid.UUID(e.project)
			lead := e.exceptionActor(t, "docs-comparison-lead", []roleInput{{Role: "tech_lead", ProjectID: &project}})
			_, err := e.owner.Exec(t.Context(), "DELETE FROM connect.connection_scope WHERE organization_id=$1 AND area_id=$2",
				uuid.UUID(e.orgID), e.areas["42"])
			require.NoError(t, err)

			component := &envelope.ScanComponent{Id: &e.goComponent, PathPrefix: "services/billing"}
			sarif := reportSpec{
				name: "report.sarif", kind: tt.kind, format: "sarif", formatVersion: "2.1.0",
				producer: tt.producer, version: "1", profileID: "git-markdown-openapi", component: component,
				exit: "findings", completeness: "complete",
			}
			inventory := sarif
			inventory.name, inventory.format, inventory.formatVersion = "inventory.json", "docs_json", "1"
			inventory.omitScannedCount = true
			inventory.content = []byte(`{"format_version":"1","path_prefix":"services/billing","anchor_rule":"github","documents":[]}`)
			base, head := strings.Repeat("1", 40), strings.Repeat("2", 40)
			persistent := hit{rule: "persistent", path: tt.path, line: 2}
			sarif.content = sarifOf(persistent, hit{rule: "repaired", path: tt.path, line: 4})
			first := e.submit(t, reportPackageOf(t, _checksInstance, base, sarif, inventory))
			ids := e.identities(t, first)
			require.Len(t, ids, 2)
			assert.Equal(t, "persistent", ids[0].rule)
			assert.Equal(t, "repaired", ids[1].rule)

			sarif.content = sarifOf(persistent)
			// The later inventory belongs to the same scan scope and has no finding occurrences.
			sarif.reportTimeOffset, inventory.reportTimeOffset = 2*time.Minute, 2*time.Minute
			e.submit(t, reportPackageOf(t, _checksInstance, head, sarif, inventory))
			r := e.call(t, lead, "", http.MethodGet,
				technicalComparisonURL(e.goComponent, base, head, tt.kind), nil, nil)
			require.Equal(t, http.StatusOK, r.Code, r.Body.String())
			result := decode[openapi.TechnicalComparison](t, r)
			assert.True(t, result.Comparable, "%+v", result)
			require.Len(t, result.Factors, 1)
			assert.Equal(t, new(1), result.Factors[0].ResolvedCount)
			assert.Equal(t, []uuid.UUID{ids[1].identity}, result.Factors[0].FindingIds)

			persistentCard := e.call(t, lead, "", http.MethodGet, "/api/v1/findings/"+ids[0].identity.String(), nil, nil)
			require.Equal(t, http.StatusOK, persistentCard.Code, persistentCard.Body.String())
			assert.Equal(t, openapi.FindingStateOpen, decode[openapi.FindingDetail](t, persistentCard).State)
			repairedCard := e.call(t, lead, "", http.MethodGet, "/api/v1/findings/"+ids[1].identity.String(), nil, nil)
			require.Equal(t, http.StatusOK, repairedCard.Code, repairedCard.Body.String())
			assert.Equal(t, openapi.FindingStateResolved, decode[openapi.FindingDetail](t, repairedCard).State)
		})
	}
}
