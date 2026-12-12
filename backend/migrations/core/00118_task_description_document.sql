-- +goose Up
ALTER TABLE normalize.task_version ADD COLUMN description_document jsonb
    CHECK (jsonb_typeof(description_document) = 'array');

-- +goose Down
ALTER TABLE normalize.task_version DROP COLUMN description_document;
