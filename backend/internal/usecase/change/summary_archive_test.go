package change

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestArchiveSummaryHeadUsesNormalizedRevision(t *testing.T) {
	const head = "de16eee6bf5f13b2945a1e4c8a96a14ff189e362"
	u := UseCase{}

	actual, err := u.fetchSummaryHead(t.Context(), entity.ID{}, entity.SummaryMR{
		MRVersion:   entity.MRVersion{HeadSHA: head},
		ArchiveOnly: true,
	})

	require.NoError(t, err)
	require.Equal(t, head, actual)
}
