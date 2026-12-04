package app

import (
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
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
		line.content = []byte("TN:craftpulse:added\nSF:payment/refund.go\nDA:1,1\nDA:2," + hits + "\nend_of_record\n")
		submit(reportPackage(t, sha, spec, line))
	}
	report(_headA, "5002", "7002", `<testcase name="known"/>`, "0", -32*24*time.Hour)
	report(_headB, "5001", "7001", `<testcase name="known"/><testcase name="added" time="2"><failure/></testcase>`, "1", -7*24*time.Hour)
	e.codeImporter(t, admin)(ciManifest("42"), ciAttempt(t, attemptSpec{id: "7003", run: "5001", job: "unit", fingerprint: _linux, status: "success", no: 2, seconds: 10}))
	retry := gitlabCI("5001", "7003")
	retry.AttemptNo = ptr(2)
	submit(reportPackage(t, _headB, reportSpec{
		name: "retry.xml", kind: "junit", format: "junit_xml", producer: "pytest", version: "1", ci: retry,
		exit: "success", completeness: "complete", reportTimeOffset: -6 * 24 * time.Hour, content: []byte(`<testsuite><testcase name="added" time="4"/></testsuite>`),
	}))
	for kind, id := range map[string]uuid.UUID{"team": e.team, "project": e.project, "service": svc} {
		t.Run(kind, func(t *testing.T) {
			path := "/api/v1/test-history?month=2026-11&scope_kind=" + kind + "&scope_id=" + id.String()
			got := decode[openapi.TestHistory](t, codeRead(t, e.loginEnv, e.admin, path, "TestHistory"))
			require.Len(t, got.Months, 6)
			assert.Equal(t, openapi.TestHistoryMonth{Month: "2026-10", Runs: 1, Seen: 1, Added: 1}, got.Months[4])
			assert.Equal(t, openapi.TestHistoryMonth{Month: "2026-11", Runs: 1, Seen: 2, Added: 1}, got.Months[5])
			assert.EqualValues(t, 1, got.JunitRuns)
			assert.EqualValues(t, 2, got.CasesSeen)
			assert.EqualValues(t, 1, got.NewCases)
			assert.EqualValues(t, 1, got.FailingCases)
			require.Len(t, got.CaseProfiles, 1)
			profile := got.CaseProfiles[0]
			assert.Equal(t, "added", profile.Name)
			assert.EqualValues(t, 2, profile.Executions)
			assert.EqualValues(t, 1, profile.Failures)
			assert.EqualValues(t, 1, profile.Runs)
			assert.EqualValues(t, 2, profile.Timed)
			require.NotNil(t, profile.P95Ms)
			assert.EqualValues(t, 4000, *profile.P95Ms)
			assert.EqualValues(t, 1, got.MappedCases)
			require.Len(t, got.Attention, 1)
			failure := got.Attention[0]
			assert.Equal(t, "added", failure.Name)
			assert.EqualValues(t, 1, failure.FailedRuns)
			assert.Equal(t, &failure.LastFailure, failure.MixedPass)
			assert.Equal(t, &failure.LastFailure, failure.MixedFailure)
			executions := decode[openapi.TestExecutionPage](t, codeRead(t, e.loginEnv, e.admin, "/api/v1/pipelines/"+failure.LastFailure.String()+"/test-executions?case_id="+failure.CaseId.String(), "TestExecutionPage"))
			require.Len(t, executions.Data, 2)
			assert.Equal(t, failure.CaseId, executions.Data[0].TestCase.Id)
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
