-- +goose Up
ALTER TABLE sync.lease
    ADD COLUMN github_ci boolean NOT NULL DEFAULT false,
    DROP CONSTRAINT lease_pkey,
    ADD PRIMARY KEY (organization_id, connection_id, github_ci);

DROP INDEX view.operation_active_uq;
CREATE UNIQUE INDEX operation_active_uq ON view.operation (organization_id, requested_by, kind, resource_kind, resource_id,
    (coalesce(kind = 'sync_run' AND parameters->>'data_kind' = 'ci', false)))
    WHERE status IN ('queued', 'running');

-- +goose Down
-- Drain active syncs before rollback. Never discard an in-flight operation.
DROP INDEX view.operation_active_uq;
CREATE UNIQUE INDEX operation_active_uq ON view.operation (organization_id, requested_by, kind, resource_kind, resource_id)
    WHERE status IN ('queued', 'running');
ALTER TABLE sync.lease DROP CONSTRAINT lease_pkey, DROP COLUMN github_ci,
    ADD PRIMARY KEY (organization_id, connection_id);
