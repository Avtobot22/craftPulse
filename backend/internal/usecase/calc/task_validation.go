package calc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// RequestTaskValidation creates an isolated flow series and queues the manifest window.
// Scheduled recounts continue to update the team's regular series.
func (u *UseCase) RequestTaskValidation(ctx context.Context, org, team entity.ID, w entity.Window, asOf time.Time) (entity.ID, error) {
	if org.IsZero() || team.IsZero() || w.From.IsZero() || !w.From.Before(w.To) || w.To.After(asOf) ||
		(w.Step != entity.StepWeek && w.Step != entity.StepMonth) {
		return entity.ID{}, errors.New("calc: validation requires organization, team, week or month, and from < to <= as-of")
	}
	id, err := u.d.NewID()
	if err != nil {
		return entity.ID{}, fmt.Errorf("calc: validation id: %w", err)
	}
	scope, err := json.Marshal(teamScope{Kind: _scopeTeam, TeamID: team, ValidationID: id})
	if err != nil {
		return entity.ID{}, fmt.Errorf("calc: validation scope: %w", err)
	}
	series, err := u.ensureScopedSeries(ctx, org, scope, entity.MetricSetFlow, w.Step)
	if err != nil {
		return entity.ID{}, err
	}
	return series.ID, u.Refresh(ctx, org, series.ID, w, asOf)
}
