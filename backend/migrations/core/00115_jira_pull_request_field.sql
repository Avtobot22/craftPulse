-- +goose Up
ALTER TABLE connect.connection ADD COLUMN pull_request_field text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE connect.connection DROP COLUMN pull_request_field;
