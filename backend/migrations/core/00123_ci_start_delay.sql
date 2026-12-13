-- +goose Up
-- Job creation to start includes dependencies and scheduling. I12 requires
-- a provider-measured queue duration and must not consume this observation.
ALTER TABLE normalize.ci_attempt_version ADD COLUMN start_delay_seconds double precision
    CHECK (start_delay_seconds >= 0 AND start_delay_seconds < 'Infinity'::double precision);

-- +goose Down
ALTER TABLE normalize.ci_attempt_version DROP COLUMN start_delay_seconds;
