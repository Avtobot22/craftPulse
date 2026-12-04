-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('I11', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i11', '{}'),
    ('I12', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i12', '{}'),
    ('I13', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i13', '{}'),
    ('I15', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i15', '{}'),
    ('I16', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i16', '{}'),
    ('I17', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i17', '{}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN ('I11','I12','I13','I15','I16','I17');
