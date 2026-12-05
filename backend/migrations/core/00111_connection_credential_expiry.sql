-- +goose Up
ALTER TABLE connect.connection ADD COLUMN credential_expires_at timestamptz;

-- +goose Down
ALTER TABLE connect.connection DROP COLUMN credential_expires_at;
