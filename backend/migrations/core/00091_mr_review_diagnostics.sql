-- +goose Up
ALTER TABLE normalize.mr_version ADD COLUMN review_diagnostics jsonb;
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('A12', 1, 'ratio', 'docs/product/metrics/activity.md#a12', '{}'),
    ('A16', 1, 'count', 'docs/product/metrics/activity.md#a16', '{"estimators":["queue_count","oldest_seconds","without_second_review"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN ('A12','A16');
ALTER TABLE normalize.mr_version DROP COLUMN review_diagnostics;
