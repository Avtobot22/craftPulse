-- +goose Up
ALTER TABLE calc.definition DROP CONSTRAINT definition_unit_check;
ALTER TABLE calc.definition ADD CONSTRAINT definition_unit_check CHECK (unit IN ('count', 'seconds', 'ratio', 'deployments/day'));
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('I37', 1, 'deployments/day', 'docs/product/metrics/ci-cd.md#i37', '{}'),
    ('I38', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i38', '{}'),
    ('I39', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i39', '{}'),
    ('I40', 1, 'seconds', 'docs/product/metrics/ci-cd.md#i40', '{}'),
    ('I41', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i41', '{}'),
    ('I42', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i42', '{}'),
    ('I43', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i43', '{}'),
    ('I46', 1, 'ratio', 'docs/product/metrics/ci-cd.md#i46', '{}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version=1 AND metric_id IN ('I37','I38','I39','I40','I41','I42','I43','I46');

ALTER TABLE calc.definition DROP CONSTRAINT definition_unit_check;
ALTER TABLE calc.definition ADD CONSTRAINT definition_unit_check CHECK (unit IN ('count', 'seconds', 'ratio'));
