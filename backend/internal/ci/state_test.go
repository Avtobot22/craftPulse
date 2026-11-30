package ci_test

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/ci"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestStore_AddRunCanRetryAfterIncompleteCopy(t *testing.T) {
	store := ci.NewStore(t.TempDir())
	dir := t.TempDir()
	first, second := filepath.Join(dir, "first.xml"), filepath.Join(dir, "second.xml")
	report := []byte("<testsuites/>")
	require.NoError(t, os.WriteFile(first, []byte("<testsuites>"), 0o600))
	run := &envelope.ScanToolRun{
		Id: "tests", Completeness: envelope.ScanToolRunCompletenessComplete,
		Reports: []envelope.ScanReport{
			{ReportFormat: envelope.ScanReportReportFormatJunitXml},
			{ReportFormat: envelope.ScanReportReportFormatJunitXml},
		},
	}
	paths := []string{first, second}
	require.Error(t, store.AddRun(run, paths))
	runs, err := store.Runs()
	require.NoError(t, err)
	require.Empty(t, runs)
	assert.Equal(t, envelope.ScanToolRunCompletenessComplete, run.Completeness)
	assert.Empty(t, run.Reports[0].File.Path)

	require.NoError(t, os.WriteFile(first, report, 0o600))
	require.NoError(t, os.WriteFile(second, report, 0o600))
	require.NoError(t, store.AddRun(run, paths))
	runs, err = store.Runs()
	require.NoError(t, err)
	require.Len(t, runs, 1)
	require.Len(t, runs[0].Reports, 2)
	assert.Equal(t, envelope.ScanToolRunCompletenessComplete, runs[0].Completeness)
}

func TestStore_AddRunPublishesOnce(t *testing.T) {
	store := ci.NewStore(t.TempDir())
	errs := make(chan error, 2)
	var wg sync.WaitGroup
	for _, producer := range []string{"first", "second"} {
		wg.Go(func() {
			errs <- store.AddRun(&envelope.ScanToolRun{Id: "same", Producer: producer}, nil)
		})
	}
	wg.Wait()
	close(errs)
	successes := 0
	for err := range errs {
		if err == nil {
			successes++
		} else {
			require.ErrorIs(t, err, ci.ErrRunExists)
		}
	}
	assert.Equal(t, 1, successes)
	runs, err := store.Runs()
	require.NoError(t, err)
	require.Len(t, runs, 1)
}
