package app

import (
	"net/http"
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

func TestComponentComplexity_ProjectBaselines(t *testing.T) {
	t.Parallel()
	e := newIdentityEnv(t)
	project := uuid.UUID(e.project)
	path := "/api/v1/projects/" + project.String() + "/baselines"
	include := path + "?include_component_complexity=true"
	manifest := manifestOf(envelope.ManifestSchemaIdMergeRequests, envelope.SourceProviderGitlab, _checksInstance, "42")
	e.submit(t, pack(t, manifest, mrRepository(t, "42", "team/billing", "r1")))
	profile := e.confirm(t, project, `"0"`, uuid.New(),
		row(e.goComponent, "go", "code", "builtin", "go-default"),
		row(e.goComponent, "", "secrets", "builtin", "gitleaks-default"),
		row(e.goComponent, "", "sca", "builtin", "trivy-default"),
	)
	require.Equal(t, http.StatusCreated, profile.Code, profile.Body.String())
	get := func(target string) openapi.BaselineList {
		t.Helper()
		rec := e.call(t, e.lead, "", http.MethodGet, target, nil, nil)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		return decode[openapi.BaselineList](t, rec)
	}
	submit := func(sha, branch, job, completeness string, offset time.Duration, threshold int) entity.Receipt {
		t.Helper()
		spec := codeReportSpec(t, e.goComponent, "go-functions.csv", "lizard", entity.CodeFormatLizard)
		spec.component.PathPrefix = "services/billing"
		spec.ci = gitlabCI("5"+job, job)
		spec.ci.RefName = branch
		spec.completeness, spec.reportTimeOffset = completeness, offset
		spec.thresholds = &envelope.ScanFunctionThresholds{CcnThreshold: threshold, NlocThreshold: 50}
		return e.submit(t, reportPackageOf(t, _checksInstance, sha, spec))
	}
	first, latest := strings.Repeat("a", 40), strings.Repeat("c", 40)
	submit(first, "main", "7801", "complete", 0, 10)
	submit(latest, "main", "7802", "complete", time.Minute, 13)
	submit(strings.Repeat("d", 40), "main", "7803", "partial", 2*time.Minute, 1)
	submit(strings.Repeat("e", 40), "feature", "7804", "complete", 3*time.Minute, 1)
	restricted := submit(strings.Repeat("f", 40), "main", "7805", "complete", 4*time.Minute, 1)
	changed, err := e.owner.Exec(t.Context(), `UPDATE normalize.source_object SET restricted = true
		WHERE organization_id = $1 AND id = (SELECT run_id FROM normalize.report WHERE receipt_id = $2)`,
		uuid.UUID(e.orgID), uuid.UUID(restricted.ID))
	require.NoError(t, err)
	require.EqualValues(t, 1, changed.RowsAffected())

	denied := get(include).ComponentComplexity
	require.NotNil(t, denied)
	assert.Empty(t, *denied, "upstream denial hides analyzer evidence even from the project lead")
	_, err = e.owner.Exec(t.Context(), "DELETE FROM connect.connection_scope WHERE organization_id=$1 AND area_id=$2", uuid.UUID(e.orgID), e.areas["42"])
	require.NoError(t, err)
	assert.Nil(t, get(path).ComponentComplexity, "the ordinary catalog does not request the chart projection")
	result := get(include).ComponentComplexity
	require.NotNil(t, result)
	require.Len(t, *result, 2)
	byID := map[uuid.UUID]openapi.ComponentComplexity{}
	for _, entry := range *result {
		byID[entry.ComponentId] = entry
	}
	measured := byID[e.goComponent]
	assert.Equal(t, "services/billing", measured.ComponentPath)
	assert.Equal(t, new("Repository 42"), measured.RepositoryName)
	assert.Equal(t, new("main"), measured.Branch)
	assert.Equal(t, "go", measured.Language)
	assert.Equal(t, entity.ComplexityMeasured, string(measured.State))
	assert.Equal(t, new(latest), measured.Sha)
	assert.NotNil(t, measured.RunId)
	assert.Equal(t, new(13), measured.CcnThreshold)
	assert.Equal(t, new(0), measured.FunctionsAboveThreshold, "a function at the threshold is not above it")
	assert.Equal(t, new(3), measured.MeasuredFunctions, "reports of successive revisions are not summed")
	unmeasured := byID[e.docs]
	assert.Equal(t, entity.ComplexityProfileMissing, string(unmeasured.State))
	assert.Nil(t, unmeasured.MeasuredFunctions)
	assert.Nil(t, unmeasured.FunctionsAboveThreshold)
	outsider := e.exceptionActor(t, "complexity-outsider", []roleInput{{Role: "developer", ProjectID: &e.other}})
	assert.Equal(t, http.StatusNotFound, e.call(t, outsider, "", http.MethodGet, include, nil, nil).Code)
}
