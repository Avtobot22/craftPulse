-- +goose Up
ALTER TABLE normalize.task_version
    ADD COLUMN IF NOT EXISTS description text,
    ADD COLUMN IF NOT EXISTS related_tasks jsonb;

-- +goose Down
-- Older readers and writers use an explicit column list and can omit the nullable columns.
-- Retain synchronized source content across application rollback.
SELECT 1;
