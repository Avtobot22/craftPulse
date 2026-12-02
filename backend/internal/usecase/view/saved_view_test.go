package view

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestSavedViewPreservesX03Filters(t *testing.T) {
	for _, raw := range []string{
		`{"min_task_age_seconds":0,"over_target":false}`,
		`{"min_task_age_seconds":86400,"over_target":true}`,
	} {
		var want struct {
			Age    int64 `json:"min_task_age_seconds"`
			Target bool  `json:"over_target"`
		}
		require.NoError(t, json.Unmarshal([]byte(raw), &want))
		filters, err := parseSavedFilters(json.RawMessage(raw), entity.StepWeek)
		require.NoError(t, err)
		query := filters.query(entity.ID{}, &entity.CalcRevision{})
		require.Equal(t, &want.Age, query.Filter.MinTaskAgeSeconds)
		require.Equal(t, &want.Target, query.Filter.OverTarget)
	}
	_, err := parseSavedFilters(json.RawMessage(`{"min_task_age_seconds":-1}`), entity.StepWeek)
	require.Error(t, err)
}
