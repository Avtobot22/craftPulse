package app

import (
	"math"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestTaskHistoryArchiveCoversOnlyNormalizedEvents(t *testing.T) {
	t.Parallel()
	e := newNormalizeEnv(t)
	ctx := t.Context()
	to := e.clock.Now().Add(-time.Hour)
	from := to.Add(-7 * 24 * time.Hour)
	m := manifestOf(envelope.ManifestSchemaIdTaskEvents, envelope.SourceProviderUniversal, "history.example.test", e.project.String())
	tasks := manifestOf(envelope.ManifestSchemaIdTasks, envelope.SourceProviderUniversal, m.Source.InstanceKey, e.project.String())
	require.Equal(t, entity.ReceiptAccepted, e.imported(t, e.admin, pack(t, tasks, task(t, "E-1", "Проверка выплат", "1"))).Status)
	e.drain(t)
	m.Period = envelope.Period{From: &from, To: &to}
	m.Selection.TotalCount = new(1)
	event := mrRecord(t, "task_event", "E-1/created", "E-1", "1",
		envelope.TaskEventV1{TaskNativeId: "E-1", EventKind: envelope.TaskEventV1EventKindCreated})
	event.RecordClass, event.EventTime = "event", &from
	form := entity.ImportFile{
		ProjectID: e.project, SchemaID: "task_events", SchemaVersion: "1",
		InstanceKey: m.Source.InstanceKey, Provider: entity.ProviderUniversal, Format: entity.ImportArchive,
	}
	form.Content = pack(t, m, event)
	r, err := e.uc.Import(ctx, e.admin, form)
	require.NoError(t, err)
	require.NoError(t, e.uc.ProcessPackage(ctx, e.orgID, r.ID))
	e.drain(t)
	receipt, err := e.uc.Receipt(ctx, e.admin, r.ID)
	require.NoError(t, err)
	require.Equal(t, entity.ReceiptAccepted, receipt.Status)
	area, err := e.norm.AreaOf(ctx, e.orgID, *receipt.SourceInstanceID, entity.ObjectTrackerProject, e.project.String())
	require.NoError(t, err)
	scope := e.areaScope(t, e.admin, area)
	coverage, err := e.norm.TaskImportHistory(ctx, scope, e.orgID, area, math.MaxInt64, e.clock.Now())
	require.NoError(t, err)
	require.NotNil(t, coverage)
	require.True(t, coverage.From.Equal(from) && coverage.To.Equal(to))
	coverage, err = e.norm.TaskImportHistory(ctx, scope, e.orgID, area, 0, e.clock.Now())
	require.NoError(t, err)
	require.Nil(t, coverage)
	m.Completeness = envelope.ManifestCompletenessUnknown
	extra := mrRecord(t, "task_event", "E-2/created", "E-2", "1",
		envelope.TaskEventV1{TaskNativeId: "E-2", EventKind: envelope.TaskEventV1EventKindCreated})
	extra.RecordClass, extra.EventTime = "event", &from
	form.Content = pack(t, m, extra)
	r, err = e.uc.Import(ctx, e.admin, form)
	require.NoError(t, err)
	require.NoError(t, e.uc.ProcessPackage(ctx, e.orgID, r.ID))
	e.drain(t)
	coverage, err = e.norm.TaskImportHistory(ctx, scope, e.orgID, area, math.MaxInt64, e.clock.Now())
	require.NoError(t, err)
	require.Nil(t, coverage, "the archived interval omits an already known event")
	m.Completeness, m.Selection.TotalCount = envelope.ManifestCompletenessComplete, new(2)
	form.Content = pack(t, m, event, event)
	r, err = e.uc.Import(ctx, e.admin, form)
	require.NoError(t, err)
	require.NoError(t, e.uc.ProcessPackage(ctx, e.orgID, r.ID))
	duplicateEventReceipt, err := e.uc.Receipt(ctx, e.admin, r.ID)
	require.NoError(t, err)
	require.Equal(t, entity.ReceiptAccepted, duplicateEventReceipt.Status)
	coverage, err = e.norm.TaskImportHistory(ctx, scope, e.orgID, area, math.MaxInt64, e.clock.Now())
	require.NoError(t, err)
	require.Nil(t, coverage, "equal row counts cannot hide a duplicated original event and a missing event")

	form.Content = pack(t, m, event, extra)
	r, err = e.uc.Import(ctx, e.admin, form)
	require.NoError(t, err)
	require.NoError(t, e.uc.ProcessPackage(ctx, e.orgID, r.ID))
	coverage, err = e.norm.TaskImportHistory(ctx, scope, e.orgID, area, math.MaxInt64, e.clock.Now())
	require.NoError(t, err)
	require.NotNil(t, coverage, "a complete archive may consist of replay records")
	m.Area.NativeId = "another-project"
	form.Content = pack(t, m, event, extra)
	_, err = e.uc.Import(ctx, e.admin, form)
	require.Error(t, err)
}
