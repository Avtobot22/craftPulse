package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/cookie"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/middleware"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
)

func TestFindingBodyMatchesContract(t *testing.T) {
	t.Parallel()
	contract, err := openapi3.NewLoader().LoadFromFile("../../../../../../docs/technical-specification/openapi.yaml")
	require.NoError(t, err)
	schema := contract.Components.Schemas["FindingDetail"].Value
	for _, kind := range []string{entity.FindingCode, entity.FindingSecret} {
		t.Run(kind, func(t *testing.T) {
			body, err := findingBody(&entity.FindingDetail{
				FindingIdentity: entity.FindingIdentity{ID: entity.ID{1}, AreaID: entity.ID{3}, Kind: kind, FirstSeenAt: time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC)},
				Observation: entity.FindingOccurrence{
					RuleID: "example", Path: "example.go", LineStart: new(2), NativeSeverity: "high",
					Evidence: json.RawMessage(`{"rule_name":"Rule name","snippet":"synthetic-marker"}`),
				},
				Report: entity.TechnicalReport{ID: entity.ID{2}, SHA: strings.Repeat("a", 40), Mode: "import", Completeness: "complete"},
				State:  entity.FindingNewlyObserved,
			})
			require.NoError(t, err)
			raw, err := json.Marshal(body)
			require.NoError(t, err)
			var value any
			require.NoError(t, json.Unmarshal(raw, &value))
			require.NoError(t, schema.VisitJSON(value))
			assert.Contains(t, string(raw), `"area_id":"03000000-0000-0000-0000-000000000000"`)
			assert.NotContains(t, string(raw), "synthetic-marker")
			if kind == entity.FindingSecret {
				assert.Empty(t, body.Evidence)
			} else {
				assert.Equal(t, "Rule name", body.Evidence["rule_name"])
			}
		})
	}
}

func TestFindingBodyShowsApplicableGuidance(t *testing.T) {
	t.Parallel()

	const content = `{"rule_description":"Report rule description","package":{"fixed_version":"1.2.3"}}`
	for _, tc := range []struct {
		name, kind, mode, profile, producer, rule, evidence string
		description, remediation, fixed                     string
	}{
		{
			name: "native code", kind: entity.FindingCode, mode: entity.CheckModeBuiltin,
			profile: "python-default", producer: "ruff", rule: "F401",
			description: "Ruff нашёл импорт", remediation: "Удалите лишний импорт",
		},
		{
			name: "native docs", kind: entity.FindingDocs, mode: entity.CheckModeBuiltin,
			profile: "git-markdown-openapi", producer: "craftpulse-docs", rule: "missing-anchor", evidence: content,
			description: "Report rule description", remediation: "Сверьте якорь",
		},
		{
			name: "unrelated profile", kind: entity.FindingCode, mode: entity.CheckModeBuiltin,
			profile: "js-default", producer: "ruff", rule: "F401",
		},
		{
			name: "import", kind: entity.FindingCode, mode: entity.CheckModeImport,
			profile: "python-default", producer: "ruff", rule: "F401", evidence: content,
			description: "Report rule description",
		},
		{
			name: "dependency", kind: entity.FindingDependency, mode: entity.CheckModeImport,
			evidence: content, description: "Report rule description", fixed: "1.2.3",
		},
		{
			name: "secret", kind: entity.FindingSecret, mode: entity.CheckModeBuiltin,
			profile: "python-default", producer: "ruff", rule: "F401", evidence: content,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := findingBody(&entity.FindingDetail{
				FindingIdentity: entity.FindingIdentity{Kind: tc.kind},
				Observation:     entity.FindingOccurrence{RuleID: tc.rule, Evidence: json.RawMessage(tc.evidence)},
				Report:          entity.TechnicalReport{Mode: tc.mode, ProfileID: tc.profile, Producer: tc.producer},
			})
			require.NoError(t, err)
			for key, prefix := range map[string]string{
				"rule_description": tc.description, "remediation": tc.remediation, "fixed_version": tc.fixed,
			} {
				if prefix == "" {
					assert.NotContains(t, got.Evidence, key)
				} else {
					assert.True(t, strings.HasPrefix(got.Evidence[key], prefix), "%s: %q", key, got.Evidence[key])
				}
			}
		})
	}
}

type findingPipelineStub struct {
	usecase.Logins
	usecase.Access
	usecase.Findings
	usecase.CodeDetails
	finding            entity.FindingDetail
	run                entity.CIRunVersion
	roleErr, sourceErr error
	reads              []entity.ID
}

func (*findingPipelineStub) Authenticate(context.Context, string) (entity.Subject, error) {
	return entity.Subject{UserID: entity.ID{1}}, nil
}

func (s *findingPipelineStub) Authorize(_ context.Context, _ entity.Subject, request entity.AccessRequest) (entity.Scope, error) {
	if request.Action == "ci.read" {
		return entity.Scope{}, s.roleErr
	}
	return entity.Scope{}, nil
}

func (s *findingPipelineStub) GetFinding(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.FindingDetail, error) {
	return s.finding, nil
}

func (s *findingPipelineStub) Pipeline(_ context.Context, _ entity.Subject, _ entity.Scope, id entity.ID) (entity.PipelineDetail, error) {
	s.reads = append(s.reads, id)
	return entity.PipelineDetail{Run: entity.CIRun{Run: s.run}}, s.sourceErr
}

func TestFindingRouteLinksOnlyReadablePipelineAtSameSHAAndArea(t *testing.T) {
	t.Parallel()

	const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	area, unrelated := entity.ID{1}, entity.ID{2}
	findingID, runID := entity.ID{3}, entity.ID{4}
	for _, tc := range []struct {
		name, kind, runSHA string
		runArea            entity.ID
		roleErr, sourceErr error
		linked             bool
	}{
		{name: "code", kind: entity.FindingCode, runSHA: sha, runArea: area, linked: true},
		{name: "docs", kind: entity.FindingDocs, runSHA: sha, runArea: area, linked: true},
		{name: "unrelated SHA", kind: entity.FindingCode, runSHA: strings.Repeat("b", 40), runArea: area},
		{name: "unrelated area", kind: entity.FindingCode, runSHA: sha, runArea: unrelated},
		{name: "CI role required", kind: entity.FindingCode, runSHA: sha, runArea: area, roleErr: entity.ErrForbidden},
		{name: "source access required", kind: entity.FindingCode, runSHA: sha, runArea: area, sourceErr: entity.ErrNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stub := &findingPipelineStub{
				finding: entity.FindingDetail{
					FindingIdentity: entity.FindingIdentity{ID: findingID, Kind: tc.kind, AreaID: area},
					Report:          entity.TechnicalReport{SHA: sha}, ReportRunID: &runID,
				},
				run:     entity.CIRunVersion{SHA: tc.runSHA, AreaID: tc.runArea},
				roleErr: tc.roleErr, sourceErr: tc.sourceErr,
			}
			server := &Handler{findings: findings{uc: stub, code: stub, access: stub}}
			router := gin.New()
			router.ContextWithFallback = true
			api := router.Group("/api/v1", middleware.Operation(openapi.Operations), middleware.Authenticate(stub, ""), middleware.Authorize(stub, nil))
			openapi.RegisterHandlers(api, openapi.NewStrictHandler(server, nil))

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/findings/"+findingID.String(), http.NoBody)
			req.AddCookie(&http.Cookie{Name: cookie.Session, Value: "test-session"})
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, req)

			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			var body openapi.FindingDetail
			require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
			if tc.linked {
				require.Equal(t, new(uuid.UUID(runID)), body.Report.PipelineId)
			} else {
				require.Nil(t, body.Report.PipelineId)
			}
			if tc.roleErr != nil {
				require.Empty(t, stub.reads)
			} else {
				require.Equal(t, []entity.ID{runID}, stub.reads)
			}
		})
	}
}
