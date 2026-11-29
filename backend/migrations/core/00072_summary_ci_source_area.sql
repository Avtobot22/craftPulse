-- +goose Up
ALTER TABLE change.summary_revision ADD COLUMN ci_source_area_id uuid;

-- +goose Down
ALTER TABLE change.summary_revision DROP COLUMN ci_source_area_id;
