-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('A16', 2, 'count', 'docs/product/metrics/activity.md#a16', '{"estimators":["queue_count","oldest_seconds","without_second_review","reviewer_coverage","outside_owner"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=2 AND metric_id='A16';
