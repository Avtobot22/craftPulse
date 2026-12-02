package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestTaskDeliverySelectsNewestVisibleRunOnExactHead(t *testing.T) {
	mr, unconfirmed, unavailable := entity.ID{1}, entity.ID{2}, entity.ID{3}
	oldHead, older, current, denied := entity.ID{4}, entity.ID{5}, entity.ID{6}, entity.ID{7}
	now := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	proofs := map[entity.ID]*deliveryProof{
		mr:          {mr: entity.TaskDeliveryMR{HeadSHA: "current"}, ciState: entity.DeliveryNotConfirmed},
		unconfirmed: {mr: entity.TaskDeliveryMR{HeadSHA: "current"}, ciState: entity.DeliveryNotConfirmed},
		unavailable: {mr: entity.TaskDeliveryMR{HeadSHA: "current"}, ciState: entity.DeliveryNotConfirmed},
	}
	edges := []entity.LinkEdge{
		{From: mr, To: current},
		{From: mr, To: older},
		{From: mr, To: denied},
		{From: mr, To: oldHead},
		{From: unconfirmed, To: oldHead},
		{From: unavailable, To: denied},
	}
	versions := []entity.CIRunVersion{
		{RunID: oldHead, SHA: "previous", Outcome: entity.CISuccess, StartedAt: new(now.Add(time.Hour))},
		{RunID: older, SHA: "current", Outcome: entity.CISuccess, StartedAt: new(now.Add(-time.Hour))},
		{RunID: current, SHA: "current", Outcome: entity.CIFailed, StartedAt: &now},
	}
	assert.True(t, applyDeliveryRuns(edges, map[entity.ID]entity.LinkEnd{current: {NativeID: "42"}}, versions, proofs))
	require.NotNil(t, proofs[mr].ci)
	assert.Equal(t, current, proofs[mr].ci.Object.ID)
	assert.Equal(t, "#42", *proofs[mr].ci.Object.DisplayKey)
	assert.Equal(t, entity.CIFailed, proofs[mr].ci.Outcome)
	assert.Equal(t, entity.DeliveryConfirmed, proofs[mr].ciState)
	assert.Nil(t, proofs[unconfirmed].ci)
	assert.Equal(t, entity.DeliveryNotConfirmed, proofs[unconfirmed].ciState)
	assert.Nil(t, proofs[unavailable].ci)
	assert.Equal(t, entity.DeliveryUnavailable, proofs[unavailable].ciState)
}
