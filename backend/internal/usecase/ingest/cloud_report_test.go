package ingest

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestCloudReportObservations(t *testing.T) {
	t.Parallel()
	file := strings.Repeat("a", 64)
	result := envelope.Result{Records: []envelope.RecordResult{{
		Kind: "report_file", Class: "file", NativeNS: "same-sha/component", NativeID: "code:lint.sarif",
		SourceRevision: &file, Hash: strings.Repeat("b", 64),
	}}}
	scope := entity.ID{8}
	receipt := entity.Receipt{ID: entity.ID{1}, Channel: entity.ChannelCI, ScopeID: &scope, CloudRef: "request/42"}
	observe := func() entity.IngestRecord {
		return records(&result, entity.ID{9}, receipt, true)[0]
	}
	review := observe()
	require.Equal(t, review, observe(), "processing the same receipt is idempotent")
	result.Records[0].Hash = strings.Repeat("d", 64)
	conflict := observe()
	require.Equal(t, review.SourceRevision, conflict.SourceRevision)
	require.NotEqual(t, review.ContentHash, conflict.ContentHash, "conflicting metadata in the same execution remains detectable")
	receipt.ID, receipt.CloudRef = entity.ID{2}, "main"
	result.Records[0].Hash = strings.Repeat("c", 64) // new execution times, identical file
	main := observe()
	require.NotEqual(t, review.SourceRevision, main.SourceRevision)
	require.Equal(t, review.NativeNS, main.NativeNS)
	require.Equal(t, review.NativeID, main.NativeID)
	receipt.ID = entity.ID{3}
	require.NotEqual(t, main.SourceRevision, observe().SourceRevision, "a manual rerun is a separate observation")
	receipt.UploadTokenID = &scope
	require.Equal(t, file, observe().SourceRevision)
	receipt.UploadTokenID, receipt.ScopeID = nil, nil
	require.Equal(t, file, observe().SourceRevision)
	receipt.Channel, receipt.ScopeID = entity.ChannelSync, &scope
	require.Equal(t, file, observe().SourceRevision)
}
