-- +goose Up
-- An empty map is a scanned repository without documents. NULL means no snapshot yet.
ALTER TABLE change.cloud_source
    ADD COLUMN document_run_id uuid,
    ADD COLUMN document_paths jsonb;

-- +goose Down
ALTER TABLE change.cloud_source DROP COLUMN document_run_id, DROP COLUMN document_paths;
