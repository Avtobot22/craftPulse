-- +goose Up
ALTER TABLE normalize.sprint_version ADD COLUMN snapshot_members integer CHECK (snapshot_members >= 0);
-- +goose Down
ALTER TABLE normalize.sprint_version DROP COLUMN snapshot_members;
