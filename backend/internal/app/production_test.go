package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestProduction_ImportsAndInspectsSourceScopedEvidence(t *testing.T) {
	t.Parallel()
	e := newLinkEnv(t)
	now := e.clock.Now().UTC()
	service := uuid.New()
	_, err := e.owner.Exec(t.Context(), "UPDATE normalize.area SET area_kind='repository' WHERE area_id=$1", e.area)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.service (organization_id,id,name,status,created_at) VALUES ($1,$2,'Refunds','active',$3)", uuid.UUID(e.orgID), service, now)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.component (organization_id,id,known_seq,service_id,repository_area_id,path_prefix,status,origin,confirmed_by,confirmed_at) VALUES ($1,uuidv7(),1,$2,$3,'','confirmed','manual',$4,$5)", uuid.UUID(e.orgID), service, e.area, e.adminID, now)
	require.NoError(t, err)
	buildAt, incidentAt := now.Add(-15*time.Hour), now.Add(-10*time.Hour)
	reference := func(external string) entity.ProductionReference {
		return entity.ProductionReference{Source: "release-gateway", ExternalID: external}
	}
	rollout := func(external string, at time.Time) entity.ProductionObservation {
		digest := "sha256:" + strings.Repeat("d", 64)
		return entity.ProductionObservation{
			ProductionReference: reference(external), Exposure: "production", Environment: "primary", SourceURL: "https://source.example/releases/" + external,
			OccurredAt: at, ObservedAt: now, Deployment: &entity.ProductionDeployment{
				ServiceID: entity.ID(service), Status: "succeeded",
				ArtifactDigest: digest, SourceSHA: _headA, ChecksArtifactDigest: digest, ChecksSourceSHA: _headA, ChecksFinishedAt: new(at.Add(-time.Hour)), ChecksEvidenceURL: "https://ci.example/checks/first",
				ChangesComplete: true, Changes: []entity.ProductionChange{{AreaID: entity.ID(e.area), SHA: _headA, CommittedAt: new(buildAt.Add(-time.Hour)), URL: "https://source.example/changes/first"}},
				IncidentMapComplete: true, RolledBack: new(false), UnplannedRework: new(false),
			},
		}
	}
	first := rollout("first", buildAt)
	second := rollout("second", incidentAt.Add(-30*time.Minute))
	second.Deployment.ChecksFinishedAt = new(second.OccurredAt.Add(time.Minute))
	i := entity.ProductionObservation{
		ProductionReference: reference("observed-failure"), Exposure: "production", Environment: "primary", SourceURL: "https://incidents.example/observed-failure",
		OccurredAt: incidentAt, ObservedAt: now, Incident: &entity.ProductionIncident{Title: "Refund timeout", Signal: "incident", RequiresIntervention: true, ServiceIDs: []entity.ID{entity.ID(service)}, RecoveredAt: new(incidentAt.Add(40 * time.Minute)), KnownCause: &first.ProductionReference},
	}
	spike := i
	spike.ProductionReference = reference("uncategorized-spike")
	spike.Incident = &entity.ProductionIncident{Title: "Transient timeout spike", Signal: "error_spike", ServiceIDs: i.Incident.ServiceIDs}
	notice := i
	notice.ProductionReference = reference("self-resolved")
	notice.Incident = &entity.ProductionIncident{
		Title: "Self-resolved timeout", Signal: "incident", ServiceIDs: i.Incident.ServiceIDs,
		RecoveredAt: new(incidentAt.Add(time.Minute)), KnownCause: &second.ProductionReference,
	}
	facts := []entity.ProductionObservation{first, second, i, spike, notice}
	path := "/api/v1/projects/" + e.project.String() + "/production"
	submit := func(b *browser, batch ...entity.ProductionObservation) int {
		t.Helper()
		body, err := json.Marshal(map[string]any{"observations": batch})
		require.NoError(t, err)
		rec := e.send(t, b, http.MethodPost, path, _changing.Clone(), bytes.NewReader(body))
		if rec.Code != http.StatusNoContent {
			t.Log(rec.Body.String())
		}
		return rec.Code
	}
	assert.Equal(t, http.StatusForbidden, submit(e.member, facts...))
	roles := e.do(t, e.admin, http.MethodGet, "/api/v1/users/"+e.memberID.String()+"/roles", nil)
	require.Equal(t, http.StatusOK, roles.Code)
	techLead := e.roles(t, e.admin, e.memberID, roles.Header().Get("ETag"), []roleInput{{Role: "tech_lead", ProjectID: &e.project}})
	require.Equal(t, http.StatusOK, techLead.Code, techLead.Body.String())
	require.Equal(t, http.StatusNoContent, submit(e.member, facts...))
	require.Equal(t, http.StatusNoContent, submit(e.member, facts...))
	invalid := rollout("staging", buildAt)
	invalid.Exposure = "staging"
	assert.Equal(t, http.StatusUnprocessableEntity, submit(e.member, rollout("atomic", buildAt), invalid))
	changed := second
	changed.SourceURL = "https://source.example/conflicting"
	assert.Equal(t, http.StatusUnprocessableEntity, submit(e.member, changed))
	q := url.Values{"from": {now.Add(-24 * time.Hour).Format(time.RFC3339)}, "to": {now.Format(time.RFC3339)}}
	get := func(b *browser) openapi.ProjectProductionReport {
		return decode[openapi.ProjectProductionReport](t, codeRead(t, e.loginEnv, b, path+"?"+q.Encode(), "ProjectProductionReport"))
	}
	visible := get(e.member)
	require.Len(t, visible.Cohorts, 1)
	require.Len(t, visible.Cohorts[0].Releases, 2)
	require.Len(t, visible.Incidents, 3)
	for _, incident := range visible.Incidents {
		assert.Equal(t, "Refunds", incident.Services[0].Name)
		assert.Equal(t, 2, incident.CandidateCount)
		assert.Equal(t, "second", incident.Candidates[0].Observation.ExternalId)
		assert.Equal(t, _headA, incident.Candidates[0].Observation.Deployment.Changes[0].Sha)
	}
	points := map[string]*float64{}
	for _, m := range visible.Cohorts[0].Metrics {
		points[m.MetricId+":"+m.Estimator] = m.Measure.Value
	}
	assert.Equal(t, new(2.0), points["I37:"])
	assert.Equal(t, new(3600.0), points["I38:p50"], "same SHA delivered twice contributes once")
	assert.Equal(t, new(0.5), points["I39:"], "timing candidates and incidents without intervention do not count as change failures")
	assert.Equal(t, new(2400.0), points["I40:p50"])
	assert.Equal(t, new(0.0), points["I41:"])
	assert.Equal(t, new(0.0), points["I42:"])
	assert.Equal(t, new(0.5), points["I43:"], "checks finished after delivery cannot verify it")
	assert.Equal(t, new(1.0), points["I46:changes"])
	guide, err := os.ReadFile("../../../docs/product/metrics/ci-cd.md")
	require.NoError(t, err)
	_, fenced, found := strings.Cut(string(guide), "<!-- production-import-example -->\n```json\n")
	require.True(t, found, "documented production import example")
	example, _, found := strings.Cut(fenced, "\n```")
	require.True(t, found, "closing fence of the production import example")
	payload := strings.NewReplacer("11111111-1111-4111-8111-111111111111", service.String(),
		"22222222-2222-4222-8222-222222222222", e.area.String()).Replace(example)
	exampleImport := e.send(t, e.member, http.MethodPost, path, _changing.Clone(), strings.NewReader(payload))
	require.Equal(t, http.StatusNoContent, exampleImport.Code, exampleImport.Body.String())
	exampleWindow := url.Values{"from": {"2026-11-10T00:00:00Z"}, "to": {"2026-11-11T00:00:00Z"}}
	exampleReport := decode[openapi.ProjectProductionReport](t, codeRead(t, e.loginEnv, e.member, path+"?"+exampleWindow.Encode(), "ProjectProductionReport"))
	require.Len(t, exampleReport.Incidents, 1)
	require.NotNil(t, exampleReport.Incidents[0].Observation.Incident.ConfirmedDeployment)
	assert.Equal(t, "rollout-18", exampleReport.Incidents[0].Observation.Incident.ConfirmedDeployment.ExternalId)

	passportQuery := url.Values{"limit": {"50"}}
	for {
		passports := decode[openapi.MetricDefinitionPage](t, codeRead(t, e.loginEnv, e.member,
			"/api/v1/metric-definitions?"+passportQuery.Encode(), "MetricDefinitionPage"))
		index := slices.IndexFunc(passports.Data, func(metric openapi.MetricDefinition) bool { return metric.MetricId == "I39" })
		if index >= 0 {
			parameters := passports.Data[index].Parameters
			require.NotNil(t, parameters)
			assert.Equal(t, []any{"definition", "production_observations", "production_service_bindings"}, (*parameters)["input_types"])
			assert.Equal(t, []any{"deployment", "incident.confirmed_deployment"}, (*parameters)["contribution_objects"])
			break
		}
		require.NotNil(t, passports.NextCursor, "I39 is present in the public metric catalogue")
		passportQuery.Set("cursor", *passports.NextCursor)
	}

	e.clock.Advance(61 * time.Second)
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{{UserID: e.memberID.String(), Decision: "denied", ReasonCode: "personal_acl"}}})
	hidden := get(e.member)
	assert.True(t, hidden.AccessLimited)
	assert.Empty(t, hidden.Cohorts)
	assert.Empty(t, hidden.Incidents)
	assert.Equal(t, http.StatusForbidden, submit(e.member, rollout("denied", buildAt)))
}
