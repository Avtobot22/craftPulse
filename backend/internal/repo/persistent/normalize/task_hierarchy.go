package normalize

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *Repo) TaskHierarchyChildren(ctx context.Context, org entity.ID, parents []entity.ID, seq int64, asOf time.Time) ([]entity.ID, error) {
	rows, err := r.q(ctx).TaskHierarchyChildren(ctx, TaskHierarchyChildrenParams{
		OrganizationID: uuid.UUID(org), Parents: ids(parents), KnownSeq: seq, AsOf: asOf,
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: task hierarchy children: %w", err)
	}
	return hierarchyIDs(rows), nil
}

func (r *Repo) TaskHierarchyHistory(ctx context.Context, org entity.ID, parent entity.LinkEnd, seq int64, since, asOf time.Time) ([]entity.ID, error) {
	rows, err := r.q(ctx).TaskHierarchyHistory(ctx, TaskHierarchyHistoryParams{
		OrganizationID: uuid.UUID(org), ParentID: uuid.NullUUID{UUID: uuid.UUID(parent.ID), Valid: true}, KnownSeq: seq,
		AsOf: asOf, InstanceID: uuid.UUID(parent.InstanceID), NativeNs: parent.NativeNS, Since: since, ParentNativeID: parent.NativeID,
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: task hierarchy history: %w", err)
	}
	return hierarchyIDs(rows), nil
}

func (r *Repo) TaskHierarchyFacts(ctx context.Context, org entity.ID, areas, allowed []entity.ID, seq int64, asOf time.Time) (entity.AreaFacts, error) {
	q := r.q(ctx)
	versions, err := q.ReadTaskHierarchyVersions(ctx, ReadTaskHierarchyVersionsParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), KnownSeq: seq, AsOf: asOf,
	})
	if err != nil {
		return entity.AreaFacts{}, fmt.Errorf("normalize: task hierarchy versions: %w", err)
	}
	events, err := q.ReadTaskHierarchyEvents(ctx, ReadTaskHierarchyEventsParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), KnownSeq: seq, AsOf: asOf,
	})
	if err != nil {
		return entity.AreaFacts{}, fmt.Errorf("normalize: task hierarchy events: %w", err)
	}
	return entity.AreaFacts{Tasks: taskVersions(versions), Events: taskEvents(events)}, nil
}

func hierarchyIDs(rows []uuid.UUID) []entity.ID {
	out := make([]entity.ID, 0, len(rows))
	for _, id := range rows {
		out = append(out, entity.ID(id))
	}
	return out
}
