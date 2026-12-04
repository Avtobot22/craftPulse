-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('T01', 1, 'count', 'docs/product/metrics/tasks.md#t01', '{}'),
    ('T02', 1, 'count', 'docs/product/metrics/tasks.md#t02', '{}'),
    ('T03', 1, 'seconds', 'docs/product/metrics/tasks.md#t03', '{"estimators":["p50","p85"]}'),
    ('T09', 1, 'seconds', 'docs/product/metrics/tasks.md#t09', '{"estimators":["p50","p85"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN ('T01','T02','T03','T09');
