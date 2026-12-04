-- +goose Up
ALTER TABLE normalize.coverage_fact ADD COLUMN test_lines jsonb;
-- +goose Down
ALTER TABLE normalize.coverage_fact DROP COLUMN test_lines;
