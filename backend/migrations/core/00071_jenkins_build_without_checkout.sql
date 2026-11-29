-- +goose Up
ALTER TABLE normalize.ci_run_version
    DROP CONSTRAINT ci_run_version_sha_check,
    ADD CONSTRAINT ci_run_version_sha_check CHECK (sha = '' OR sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$');

-- +goose Down
-- Keep already collected builds without a checkout during rollback.
ALTER TABLE normalize.ci_run_version
    DROP CONSTRAINT ci_run_version_sha_check,
    ADD CONSTRAINT ci_run_version_sha_check CHECK (sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$') NOT VALID;
