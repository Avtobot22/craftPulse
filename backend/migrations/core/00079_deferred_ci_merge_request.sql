-- +goose Up
ALTER TABLE normalize.ci_run_version ADD COLUMN IF NOT EXISTS source_mr_native_id text COLLATE "C";
CREATE INDEX ci_run_version_pending_mr_idx
    ON normalize.ci_run_version (organization_id, area_id, source_mr_native_id)
    WHERE superseded_seq IS NULL AND mr_id IS NULL AND source_mr_native_id IS NOT NULL;

-- +goose Down
-- Older writers omit the nullable column. Retain the source declarations for the next upgrade.
DROP INDEX normalize.ci_run_version_pending_mr_idx;
