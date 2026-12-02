-- +goose Up
ALTER TABLE ingest.receipt ADD COLUMN task_result_pending boolean NOT NULL DEFAULT false;
CREATE INDEX task_version_receipt_idx ON normalize.task_version (organization_id, receipt_id);

-- +goose Down
DROP INDEX normalize.task_version_receipt_idx;
ALTER TABLE ingest.receipt DROP COLUMN task_result_pending;
