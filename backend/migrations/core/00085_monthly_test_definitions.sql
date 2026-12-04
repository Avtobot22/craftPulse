-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('I21', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i21', '{}'),
    ('I22', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i22', '{}'),
    ('I30', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i30', '{}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN ('I21','I22','I30');
