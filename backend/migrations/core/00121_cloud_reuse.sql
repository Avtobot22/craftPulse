-- +goose Up
ALTER TABLE change.cloud_run
    ADD COLUMN scanned jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN reused jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN reuse_seq bigint,
    ADD COLUMN finished_at timestamptz;
CREATE INDEX cloud_completed_inputs ON change.cloud_run (organization_id, project_id, scope_id, finished_at DESC)
    WHERE status='completed' AND scanned <> '{}'::jsonb;

-- +goose Down
DROP INDEX change.cloud_completed_inputs;
ALTER TABLE change.cloud_run DROP COLUMN scanned, DROP COLUMN reused, DROP COLUMN reuse_seq, DROP COLUMN finished_at;
