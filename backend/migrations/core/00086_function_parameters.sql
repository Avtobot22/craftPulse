-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters)
VALUES ('C07', 1, 'count', 'docs/product/metrics/code.md#c07', '{"threshold":5}');

-- +goose Down
DELETE FROM calc.definition WHERE metric_id='C07' AND definition_version=1;
