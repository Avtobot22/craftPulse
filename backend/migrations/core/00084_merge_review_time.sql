-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('A09', 1, 'seconds', 'docs/product/metrics/activity.md#a09', '{"estimators":["p50","p85"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id='A09';
