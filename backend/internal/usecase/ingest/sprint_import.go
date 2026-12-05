package ingest

import (
	"context"
	"encoding/json"
	"io"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func (u *UseCase) sprintImportScope(ctx context.Context, rc entity.Receipt, res *envelope.Result, cleaned io.Reader) (bool, error) {
	m := res.Manifest
	if m.Source.Provider != envelope.SourceProviderUniversal || m.Area.Kind != envelope.AreaRefKindTrackerProject ||
		m.Area.NativeId != rc.ProjectID.String() || m.Snapshot {
		return false, nil
	}
	pkg, err := envelope.ReadCleaned(cleaned, u.d.Limits)
	if err != nil {
		return false, err
	}
	var teams []entity.ID
	for _, row := range res.Records {
		if row.Rejection != nil || row.Kind != "sprint" {
			continue
		}
		rec, found, err := pkg.Record(row.No)
		if err != nil {
			return false, err
		}
		if !found {
			return false, errorf("sprint import missing record %d", row.No)
		}
		var payload envelope.SprintV1
		if err := json.Unmarshal(rec.Payload, &payload); err != nil {
			return false, err
		}
		if payload.TeamId != nil {
			id := entity.ID(*payload.TeamId)
			if !slices.Contains(teams, id) {
				teams = append(teams, id)
			}
		}
	}
	var allowed bool
	err = u.d.Tx.InOrgTx(ctx, rc.OrganizationID, func(ctx context.Context) error {
		var err error
		allowed, err = u.d.Repo.SprintImportInScope(ctx, rc.OrganizationID, *rc.ProjectID, m.Source.InstanceKey, teams, u.d.Clock.Now())
		return err
	})
	return allowed, err
}
