package app

import (
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"net/http"
	"testing"
	"time"
)

func TestTestHistory_SourceCasesAndComparableCoverage(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	_, _, _, _, area := seedTaskDelivery(t, e)
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	e.codeImporter(t, admin)(ciManifest("42"), ciAttempt(t, attemptSpec{id: "7001", run: "5001", job: "unit", fingerprint: _linux, status: "success", no: 1, seconds: 10}), ciAttempt(t, attemptSpec{id: "7002", run: "5002", job: "unit", fingerprint: _linux, status: "success", no: 1, seconds: 20}))
	svc := uuid.New()
	_, err := e.owner.Exec(t.Context(), "INSERT INTO org.service (organization_id,id,name,status,created_at) VALUES ($1,$2,'Refunds','active',$3)", uuid.UUID(e.orgID), svc, e.clock.Now())
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.component (organization_id,id,known_seq,service_id,repository_area_id,path_prefix,status,origin,confirmed_by,confirmed_at) VALUES ($1,uuidv7(),1,$2,$3,'','confirmed','manual',$4,$5)", uuid.UUID(e.orgID), svc, area, e.adminID, e.clock.Now())
	require.NoError(t, err)
	submit := e.codePackageImporter(t, admin)
	report := func(sha, run, attempt, tests, hits string, offset time.Duration) {
		t.Helper()
		spec := reportSpec{name: "refunds.xml", kind: "junit", format: "junit_xml", producer: "pytest", version: "1", ci: gitlabCI(run, attempt), exit: "success", completeness: "complete", reportTimeOffset: offset, content: []byte("<testsuite>" + tests + "</testsuite>")}
		line := spec
		line.name, line.kind, line.format, line.producer = "refunds.info", "coverage", "lcov", "lcov"
		line.content = []byte("SF:payment/refund.go\nDA:1,1\nDA:2," + hits + "\nend_of_record\n")
		submit(reportPackage(t, sha, spec, line))
	}
	report(_headA, "5002", "7002", `<testcase name="known"/>`, "0", -32*24*time.Hour)
	report(_headB, "5001", "7001", `<testcase name="known"/><testcase name="added"><failure/></testcase>`, "1", -7*24*time.Hour)
	for kind, id := range map[string]uuid.UUID{"team": e.team, "project": e.project, "service": svc} {
		t.Run(kind, func(t *testing.T) {
			path := "/api/v1/test-history?month=2026-11&scope_kind=" + kind + "&scope_id=" + id.String()
			got := decode[openapi.TestHistory](t, codeRead(t, e.loginEnv, e.admin, path, "TestHistory"))
			assert.EqualValues(t, 1, got.JunitRuns)
			assert.EqualValues(t, 2, got.CasesSeen)
			assert.EqualValues(t, 1, got.NewCases)
			assert.EqualValues(t, 1, got.FailingCases)
			require.Len(t, got.Coverage, 1)
			row := got.Coverage[0]
			require.NotNil(t, row.Previous)
			assert.EqualValues(t, 1, row.Previous.Covered)
			assert.EqualValues(t, 2, row.Current.Covered)
			assert.EqualValues(t, 2, row.Current.Total)
			assert.NotEqual(t, row.Previous.Run, row.Current.Run)
		})
	}
	assert.Equal(t, http.StatusNotFound, e.do(t, e.admin, http.MethodGet, "/api/v1/test-history?month=2026-11&scope_kind=service&scope_id="+uuid.NewString(), nil).Code)
}
