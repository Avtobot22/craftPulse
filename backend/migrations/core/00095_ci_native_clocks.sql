-- +goose Up
ALTER TABLE normalize.ci_run_version
    ADD COLUMN source_created_at timestamptz,
    ADD COLUMN trigger_source text,
    ADD COLUMN workflow_id text,
    ADD COLUMN workflow_name text;
ALTER TABLE normalize.ci_attempt_version ADD COLUMN queued_duration_seconds double precision
    CHECK (queued_duration_seconds >= 0 AND queued_duration_seconds < 'Infinity'::double precision);
CREATE INDEX ci_run_project_completion ON normalize.ci_run_version (organization_id, area_id, finished_at, run_id)
    WHERE superseded_seq IS NULL;

-- +goose Down
DROP INDEX normalize.ci_run_project_completion;
ALTER TABLE normalize.ci_attempt_version DROP COLUMN queued_duration_seconds;
ALTER TABLE normalize.ci_run_version DROP COLUMN source_created_at, DROP COLUMN trigger_source, DROP COLUMN workflow_id, DROP COLUMN workflow_name;
