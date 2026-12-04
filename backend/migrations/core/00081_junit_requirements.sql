-- +goose Up
ALTER TABLE normalize.test_execution ADD COLUMN requirement_keys text[] NOT NULL DEFAULT '{}';

CREATE INDEX test_execution_requirement_idx ON normalize.test_execution USING gin (requirement_keys)
    WHERE cardinality(requirement_keys) > 0;

-- +goose Down
ALTER TABLE normalize.test_execution DROP COLUMN requirement_keys;
