-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('T16', 1, 'seconds', 'docs/product/metrics/tasks.md#t16', '{"estimators":["active","wait","blocked"]}'),
    ('T17', 1, 'ratio', 'docs/product/metrics/tasks.md#t17', '{}'),
    ('T24', 1, 'ratio', 'docs/product/metrics/tasks.md#t24', '{}'),
    ('T34', 1, 'seconds', 'docs/product/metrics/tasks.md#t34', '{"estimators":["p50","p85"]}'),
    ('T36', 1, 'count', 'docs/product/metrics/tasks.md#t36', '{"estimators":["episodes","elapsed_seconds"]}'),
    ('A08', 1, 'ratio', 'docs/product/metrics/activity.md#a08', '{}'),
    ('A11', 1, 'count', 'docs/product/metrics/activity.md#a11', '{}'),
    ('A13', 1, 'seconds', 'docs/product/metrics/activity.md#a13', '{"estimators":["p50","p85"]}'),
    ('A14', 1, 'seconds', 'docs/product/metrics/activity.md#a14', '{"estimators":["p50","p85"]}'),
    ('A15', 1, 'ratio', 'docs/product/metrics/activity.md#a15', '{"estimators":["top_1","top_3"]}'),
    ('A25', 1, 'count', 'docs/product/metrics/activity.md#a25', '{"estimators":["episodes","elapsed_seconds"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN
    ('T16','T17','T24','T34','T36','A08','A11','A13','A14','A15','A25');
