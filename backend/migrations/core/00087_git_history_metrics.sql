-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('A01', 1, 'count', 'docs/product/metrics/activity.md#a01', '{}'),
    ('A02', 1, 'count', 'docs/product/metrics/activity.md#a02', '{}'),
    ('A03', 1, 'count', 'docs/product/metrics/activity.md#a03', '{}'),
    ('A04', 1, 'ratio', 'docs/product/metrics/activity.md#a04', '{}'),
    ('A17', 1, 'ratio', 'docs/product/metrics/activity.md#a17', '{}'),
    ('C18', 1, 'count', 'docs/product/metrics/code.md#c18', '{}'),
    ('C19', 1, 'ratio', 'docs/product/metrics/code.md#c19', '{}'),
    ('C20', 1, 'count', 'docs/product/metrics/code.md#c20', '{}'),
    ('C21', 1, 'count', 'docs/product/metrics/code.md#c21', '{}'),
    ('C23', 1, 'ratio', 'docs/product/metrics/code.md#c23', '{}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version = 1 AND metric_id IN ('A01', 'A02', 'A03', 'A04', 'A17', 'C18', 'C19', 'C20', 'C21', 'C23');
