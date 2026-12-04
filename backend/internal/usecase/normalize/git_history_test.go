package normalize

import (
	"encoding/csv"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestHistoryInventoryBindsRevisionAndFileScope(t *testing.T) {
	t.Parallel()
	sha := strings.Repeat("a", 40)
	snapshot := entity.GitHistory{SHA: sha, End: 1234, Rows: []entity.GitHistoryMeasure{{ID: "C18", Measure: "touches", Days: 30, Value: new(1.0), Samples: 1, Evidence: []entity.GitHistoryEvidence{{Path: "app.go", SHA: sha}}}}, Reverts: []entity.GitRevert{}}
	file := func() string {
		b := new(strings.Builder)
		w := csv.NewWriter(b)
		raw, err := json.Marshal(snapshot)
		require.NoError(t, err)
		require.NoError(t, w.WriteAll([][]string{{"craftpulse-lizard", "3"}, {"file", "app.go", "12"}, {"git_history", string(raw)}}))
		return b.String()
	}
	p, ok := parserOf(entity.CodeFormatLizard)
	require.True(t, ok)
	parsed, err := p.read(strings.NewReader(file()), parseInput{kind: entity.AnalysisCode, sha: sha})
	require.NoError(t, err)
	require.Equal(t, sha, parsed.code.GitHistory.SHA)
	_, err = p.read(strings.NewReader(file()), parseInput{kind: entity.AnalysisCode, sha: strings.Repeat("b", 40)})
	require.Error(t, err)
	snapshot.Rows[0].Evidence[0].Path = "other/finance.go"
	_, err = p.read(strings.NewReader(file()), parseInput{kind: entity.AnalysisCode, sha: sha})
	require.Error(t, err)
}
