-- +goose Up
ALTER TABLE normalize.docs_report ADD COLUMN quality jsonb;

INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('D02', 1, 'ratio', 'docs/product/metrics/documentation.md#d02', NULL),
    ('D04', 1, 'ratio', 'docs/product/metrics/documentation.md#d04', NULL),
    ('D08', 1, 'ratio', 'docs/product/metrics/documentation.md#d08', '{"estimators":["count","share"]}'),
    ('D09', 1, 'seconds', 'docs/product/metrics/documentation.md#d09', '{"estimators":["p50","p85"]}'),
    ('D12', 1, 'count', 'docs/product/metrics/documentation.md#d12', NULL),
    ('D13', 1, 'ratio', 'docs/product/metrics/documentation.md#d13', '{"estimators":["rules","affected_documents","share"]}'),
    ('D14', 1, 'ratio', 'docs/product/metrics/documentation.md#d14', '{"estimators":["operations","parameters"]}'),
    ('D17', 1, 'ratio', 'docs/product/metrics/documentation.md#d17', NULL),
    ('D18', 1, 'ratio', 'docs/product/metrics/documentation.md#d18', NULL);

-- +goose Down
DELETE FROM calc.point WHERE metric_id IN ('D02','D04','D08','D09','D12','D13','D14','D17','D18');
DELETE FROM calc.definition WHERE metric_id IN ('D02','D04','D08','D09','D12','D13','D14','D17','D18') AND definition_version = 1;
ALTER TABLE normalize.docs_report DROP COLUMN quality;
