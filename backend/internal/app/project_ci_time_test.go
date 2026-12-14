package app

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testadapter "github.com/Avtobot22/craftPulse/backend/internal/adapter/test"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestProjectCITime_AggregatesVisibleFinishedExecutions(t *testing.T) {
	t.Parallel()
	e := newReportEnv(t, true)
	e.grantManager(t)
	admin := entity.Subject{OrganizationID: e.orgID, UserID: entity.ID(e.adminID)}
	from := _linkMerged
	to := from.Add(5 * time.Minute)
	attempt := func(id, key, fingerprint string, number int, duration *int, finish time.Time) *envelope.Record {
		t.Helper()
		return mrRecord(t, "ci_attempt", id, "", "r1", map[string]any{
			"run_native_id": "5701", "job_key": key, "job_name": key, "config_fingerprint": fingerprint,
			"attempt_no": number, "native_status": "success", "outcome": "unknown", "allow_failure": false,
			"started_at": from.Add(-time.Minute), "finished_at": finish, "duration_s": duration,
		})
	}
	manifest := ciManifest("42", "5701")
	manifest.Area.Key = new("team/subgroup/ci-only")
	receipt := e.codeImporter(t, admin)(manifest,
		timelineRun(t, "r1", from.Add(-time.Minute), &to),
		attempt("7701", "test", _linux, 1, new(60), from),
		attempt("7702", "test", _linux, 2, new(30), from.Add(time.Minute)),
		attempt("7703", "test", _windows, 1, nil, from.Add(time.Minute)),
		attempt("7704", "other", _linux, 2, nil, from.Add(2*time.Minute)),
		mrRecord(t, "ci_attempt", "7705", "", "r1", map[string]any{
			"run_native_id": "5701", "job_key": "skipped", "job_name": "skipped", "config_fingerprint": _linux,
			"attempt_no": 1, "native_status": "skipped", "outcome": "skipped", "allow_failure": false,
			"started_at": to, "finished_at": to, "duration_s": 0,
		}),
	)
	area, err := e.runner.norm.AreaOf(t.Context(), e.orgID, *receipt.SourceInstanceID, entity.ObjectRepository, "42")
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "INSERT INTO org.project_area (organization_id,project_id,area_id,valid,known_seq) VALUES ($1,$2,$3,tstzrange($4,NULL,'[)'),1)",
		uuid.UUID(e.orgID), e.project, uuid.UUID(area), e.clock.Now())
	require.NoError(t, err)

	params := url.Values{"from": {from.Format(time.RFC3339)}, "to": {to.Format(time.RFC3339)}}
	path := "/api/v1/projects/" + e.project.String() + "/ci-time?"
	recorder := codeRead(t, e.loginEnv, e.admin, path+params.Encode(), "ProjectCITime")
	page := decode[openapi.ProjectCITime](t, recorder)
	// A run finishing exactly at the exclusive end belongs to the next period,
	// including all of its earlier jobs.
	require.Empty(t, page.Data)
	params.Set("to", to.Add(time.Second).Format(time.RFC3339))
	page = decode[openapi.ProjectCITime](t, codeRead(t, e.loginEnv, e.admin, path+params.Encode(), "ProjectCITime"))
	require.Len(t, page.Data, 2)
	assert.EqualValues(t, 2, page.JobCount)
	assert.EqualValues(t, 4, page.Attempts)
	assert.EqualValues(t, 2, page.MeasuredAttempts)
	assert.True(t, page.IncompleteHistory)
	assert.False(t, page.AccessLimited)
	row := page.Data[0]
	assert.Equal(t, "test", row.JobKey)
	assert.Equal(t, uuid.UUID(e.objectID(t, "ci_run", "5701")), row.ExamplePipelineId)
	assert.Equal(t, _linux, row.ExampleConfigFingerprint)
	assert.EqualValues(t, 3, row.Attempts)
	assert.EqualValues(t, 2, row.MeasuredAttempts)
	assert.EqualValues(t, 1, row.Retries)
	assert.EqualValues(t, 1, row.MeasuredRetries)
	assert.Equal(t, new(int64(90)), row.TotalSeconds)
	assert.Equal(t, new(int64(30)), row.RetrySeconds)
	assert.Equal(t, "other", page.Data[1].JobKey)
	assert.EqualValues(t, 1, page.Data[1].Retries)
	assert.Nil(t, page.Data[1].TotalSeconds)
	assert.Nil(t, page.Data[1].RetrySeconds)

	assert.Equal(t, http.StatusNotFound, e.do(t, e.admin, http.MethodGet,
		"/api/v1/projects/"+uuid.NewString()+"/ci-time?"+params.Encode(), nil).Code)
	params.Set("to", params.Get("from"))
	assert.Equal(t, http.StatusUnprocessableEntity, e.do(t, e.admin, http.MethodGet, path+params.Encode(), nil).Code)
}

func TestProjectCITime_ChecksAttemptRightsBeforeAggregation(t *testing.T) {
	t.Parallel()
	e := newLinkEnv(t)
	run := e.object(t, "ci_run", "run-visible", false)
	public := e.object(t, "ci_attempt", "public-attempt", false)
	private := e.object(t, "ci_attempt", "restricted-attempt", true)
	_, err := e.owner.Exec(t.Context(), "UPDATE normalize.area SET area_kind='repository' WHERE area_id=$1", e.area)
	require.NoError(t, err)
	_, err = e.owner.Exec(t.Context(), "UPDATE normalize.source_object SET current_area_id=NULL WHERE organization_id=$1 AND id=ANY($2)", uuid.UUID(e.orgID), []uuid.UUID{public, private})
	require.NoError(t, err)
	at := e.clock.Now().Add(-time.Hour)
	_, err = e.owner.Exec(t.Context(), `INSERT INTO normalize.ci_run_version
 (organization_id,known_seq,receipt_id,record_no,source_revision,content_hash,observed_at,run_id,area_id,ref_name,sha,native_status,outcome,started_at,finished_at,attempt_history,allow_failure_semantics)
 VALUES ($1,1,$2,1,'v1',decode(repeat('00',32),'hex'),$3,$4,$5,'main',$6,'success','success',$3,$3,'complete',true)`, uuid.UUID(e.orgID), uuid.New(), at, run, e.area, _headA)
	require.NoError(t, err)
	for _, row := range []struct {
		id      uuid.UUID
		name    string
		seconds int
	}{{public, "visible", 9}, {private, "secret-max", 900}} {
		_, err = e.owner.Exec(t.Context(), `INSERT INTO normalize.ci_attempt_version
 (organization_id,known_seq,receipt_id,record_no,source_revision,content_hash,observed_at,attempt_id,run_id,job_key,config_fingerprint,attempt_no,native_status,outcome,allow_failure,started_at,finished_at,duration_s)
 VALUES ($1,1,$2,1,'v1',decode(repeat('00',32),'hex'),$3,$4,$5,$6,decode(repeat('11',32),'hex'),1,'success','success',false,$3,$3,$7)`, uuid.UUID(e.orgID), uuid.New(), at, row.id, run, row.name, row.seconds)
		require.NoError(t, err)
	}
	e.rights(t, testadapter.Access{Default: "allowed", Rules: []testadapter.AccessRule{{
		UserID: e.memberID.String(), NativeID: "restricted-attempt", Decision: "denied",
	}}})
	params := url.Values{"from": {at.Format(time.RFC3339)}, "to": {e.clock.Now().Format(time.RFC3339)}}
	path := "/api/v1/projects/" + e.project.String() + "/ci-time?" + params.Encode()
	rec := codeRead(t, e.loginEnv, e.member, path, "ProjectCITime")
	assert.NotContains(t, rec.Body.String(), "secret-max")
	page := decode[openapi.ProjectCITime](t, rec)
	require.Len(t, page.Data, 1)
	assert.True(t, page.AccessLimited)
	assert.EqualValues(t, 1, page.Attempts)
	assert.EqualValues(t, 1, page.MeasuredAttempts)
	assert.Equal(t, new(int64(9)), page.Data[0].TotalSeconds)
	require.NotNil(t, page.Diagnostics)
	assert.Zero(t, page.Diagnostics.ComparableJobs, "hidden attempts invalidate completeness without entering the sample")
	assert.Empty(t, page.Diagnostics.RetryFlips)
	all := decode[openapi.ProjectCITime](t, codeRead(t, e.loginEnv, e.admin, path, "ProjectCITime"))
	require.Len(t, all.Data, 2)
	assert.False(t, all.AccessLimited)
	assert.EqualValues(t, 2, all.Attempts)
	assert.Equal(t, "secret-max", all.Data[0].JobKey)
	require.NotNil(t, all.Diagnostics)
	assert.Equal(t, 2, all.Diagnostics.ComparableJobs)
}
