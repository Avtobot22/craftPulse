package app

import (
	"bytes"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestRetroExperiment_ReviewEvidenceDecisionAndAccess(t *testing.T) {
	t.Parallel()
	e, admin := codeEnv(t)
	member := newBrowser()
	require.Equal(t, http.StatusFound, e.login(t, member, _otherSub).Code)
	project := uuid.UUID(e.project)
	require.Equal(t, http.StatusOK, e.roles(t, admin, uuid.UUID(e.member.UserID), `"0"`, []roleInput{{Role: "developer", ProjectID: &project}}).Code)

	event := func(mr, kind, actor string, at time.Time) *envelope.Record {
		r := githubEvent(t, mr, prEvent{id: mr + "-" + kind, kind: kind, actor: actor})
		r.EventTime = &at
		return r
	}
	rc := e.imported(t, e.admin, pack(t, mrManifest("42"),
		mrRepository(t, "42", "team/retro", "r1"),
		queueMR(t, "9001", "42", _created, ptr(true), []string{}, false),
		queueMR(t, "9002", "42", _t1, ptr(true), []string{"3"}, false),
		queueMR(t, "9003", "42", _t2, ptr(true), []string{"3"}, false),
		event("9002", "ready", "1", _t1), event("9002", "review", "3", _t1.Add(6*time.Hour)),
		event("9003", "ready", "1", _t2), event("9003", "review", "3", _t2.Add(2*time.Hour)),
		accountRecord(t, "1", "Author"), accountRecord(t, "3", "Reviewer"),
	))
	require.Equal(t, entity.ReceiptAccepted, rc.Status, e.records(t, rc.ID))
	e.drain(t)
	area := mrArea(t, e, rc, "42")
	bindLinkArea(t, e, area)
	(&reviewEnv{normalizeEnv: e}).confirm(t, "1", entity.PersonHuman)
	(&reviewEnv{normalizeEnv: e}).confirm(t, "3", entity.PersonHuman)
	mr := uuid.UUID(mrID(t, e, "9001"))

	path := "/api/v1/projects/" + project.String() + "/retro-experiments"
	headers := http.Header{"Origin": {_site}, "Content-Type": {"application/json"}, "Idempotency-Key": {uuid.NewString()}}
	draft := openapi.RetroExperimentInput{
		EvidenceMrId: mr, Change: "Rotate the first review", Hypothesis: "A rotation shortens initial waits",
		Baseline: openapi.RetroPeriodInput{From: &_t1, To: new(_t1.Add(24 * time.Hour))},
		FollowUp: openapi.RetroPeriodInput{From: &_t2, To: new(_t2.Add(24 * time.Hour))},
	}
	body := func(v any) *bytes.Reader { return bytes.NewReader(mustMarshal(t, v)) }
	require.Equal(t, http.StatusForbidden, e.send(t, member, http.MethodPost, path, headers, body(draft)).Code)
	rec := e.send(t, admin, http.MethodPost, path, headers, body(draft))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	saved := decode[openapi.RetroExperiment](t, rec)
	assert.Equal(t, mr, saved.Evidence.MrId)
	assert.Equal(t, openapi.RetroEvidenceWaitKind("no_reviewer"), saved.Evidence.WaitKind)
	retry := e.send(t, admin, http.MethodPost, path, headers, body(draft))
	require.Equal(t, http.StatusCreated, retry.Code, retry.Body.String())
	assert.Equal(t, saved.Id, decode[openapi.RetroExperiment](t, retry).Id)

	read := func(b *browser) openapi.RetroExperimentPage {
		return decode[openapi.RetroExperimentPage](t, codeRead(t, e.loginEnv, b, path, "RetroExperimentPage"))
	}
	page := read(member)
	require.Len(t, page.Data, 1)
	assert.False(t, page.CanManage)
	comparison := page.Data[0].Comparison
	require.NotNil(t, comparison)
	assert.Equal(t, new(21600.0), comparison.Baseline.MedianSeconds)
	assert.Equal(t, new(7200.0), comparison.FollowUp.MedianSeconds)
	assert.Equal(t, new(-14400.0), comparison.MedianSecondsDelta)
	assert.Nil(t, comparison.ResponseRateDelta, "the archived import has no completeness attestation")

	decisionPath := path + "/" + saved.Id.String() + "/decision"
	input := openapi.RetroDecisionInput{Outcome: "keep", Reason: "Both observed waits are shorter than the baseline."}
	require.Equal(t, http.StatusForbidden, e.send(t, member, http.MethodPut, decisionPath, headers, body(input)).Code)
	rec = e.send(t, admin, http.MethodPut, decisionPath, headers, body(input))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	resolved := decode[openapi.RetroExperiment](t, rec)
	require.NotNil(t, resolved.Decision)
	require.NotNil(t, resolved.Comparison)
	assert.Equal(t, input.Outcome, resolved.Decision.Outcome)
	assert.Equal(t, comparison, resolved.Comparison)
	require.Equal(t, http.StatusOK, e.send(t, admin, http.MethodPut, decisionPath, headers, body(input)).Code)
	input.Outcome = "stop"
	require.Equal(t, http.StatusConflict, e.send(t, admin, http.MethodPut, decisionPath, headers, body(input)).Code)

	// Removing the repository from the project hides its historical evidence and decision.
	_, err := e.owner.Exec(t.Context(), "DELETE FROM org.project_area WHERE organization_id=$1 AND project_id=$2 AND area_id=$3", uuid.UUID(e.orgID), project, uuid.UUID(area))
	require.NoError(t, err)
	page = read(member)
	assert.True(t, page.AccessLimited)
	assert.Empty(t, page.Data)
	require.Equal(t, http.StatusNotFound, e.send(t, admin, http.MethodPut, decisionPath, headers, body(input)).Code)
}
