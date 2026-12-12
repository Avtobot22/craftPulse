package ingest

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestJiraTaskObservationRevisions(t *testing.T) {
	t.Parallel()
	source := strings.Repeat("a", 64)
	result := envelope.Result{
		Manifest: &envelope.Manifest{SchemaId: envelope.ManifestSchemaIdTasks},
		Records:  []envelope.RecordResult{{Kind: "task", Class: "object", Hash: source, SourceRevision: &source}},
	}
	result.Manifest.Source.Provider = envelope.SourceProviderJiraCloud
	observe := func(id byte, channel entity.ReceiptChannel) string {
		t.Helper()
		receipt := entity.Receipt{ID: entity.ID{id}, Channel: channel}
		got := records(&result, entity.ID{8}, receipt, true)[0]
		task := entity.TaskVersion{Revision: entity.Revision{Source: got.SourceRevision}, Record: entity.RecordRef{ReceiptID: receipt.ID}}
		require.Equal(t, source, task.ManifestRevision())
		return got.SourceRevision
	}
	// A later observation may restore the identical panel after the PR was removed.
	require.NotEqual(t, observe(1, entity.ChannelSync), observe(2, entity.ChannelSync))
	require.Equal(t, source, observe(3, entity.ChannelImport))
}
