package normalize

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *Repo) TaskIDsBySource(ctx context.Context, org, instance entity.ID, namespace string, natives []string, seq int64) (map[string]entity.ID, error) {
	rows, err := r.q(ctx).TaskIDsBySource(ctx, TaskIDsBySourceParams{
		OrganizationID: uuid.UUID(org), InstanceID: uuid.UUID(instance), NativeNs: namespace, NativeIds: natives, KnownSeq: seq,
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: related task identities: %w", err)
	}
	out := make(map[string]entity.ID, len(rows))
	for _, row := range rows {
		out[row.NativeID] = entity.ID(row.ID)
	}
	return out, nil
}

func (r *Repo) TaskViewFacts(ctx context.Context, org, area, task entity.ID, seq int64, allowed []entity.ID) ([]entity.TaskVersion, []entity.TaskEvent, error) {
	q := r.q(ctx)
	versions, err := q.ReadTaskViewVersion(ctx, ReadTaskViewVersionParams{
		OrganizationID: uuid.UUID(org), AreaID: uuid.UUID(area), TaskID: uuid.UUID(task), KnownSeq: seq, Allowed: ids(allowed),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("normalize: task detail version: %w", err)
	}
	if len(versions) == 0 {
		return nil, nil, nil
	}
	events, err := q.ReadTaskViewEvents(ctx, ReadTaskViewEventsParams{
		OrganizationID: uuid.UUID(org), AreaID: uuid.UUID(area), TaskID: uuid.UUID(task), KnownSeq: seq, Allowed: ids(allowed),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("normalize: task detail events: %w", err)
	}
	return taskVersions(versions), taskEvents(events), nil
}
