-- +goose Up
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters) VALUES
    ('C24', 1, 'seconds', 'docs/product/metrics/code.md#c24', '{"estimators":["p50","p90","oldest"]}'),
    ('C25', 1, 'count', 'docs/product/metrics/code.md#c25', '{"estimators":["net","new","resolved","newly_observed","settings_changed","moved","accepted_risk","false_positive","not_applicable"]}'),
    ('S31', 1, 'seconds', 'docs/product/metrics/security.md#s31', '{"estimators":["p50","p90"]}'),
    ('S32', 1, 'seconds', 'docs/product/metrics/security.md#s32', '{"estimators":["p50","p85"]}'),
    ('S33', 1, 'seconds', 'docs/product/metrics/security.md#s33', '{"estimators":["p50","p85"]}'),
    ('S36', 1, 'count', 'docs/product/metrics/security.md#s36', NULL),
    ('S37', 1, 'ratio', 'docs/product/metrics/security.md#s37', '{"estimators":["false_positive","accepted_risk","not_applicable","confirmed"]}');

-- +goose Down
DELETE FROM calc.definition WHERE definition_version = 1 AND metric_id IN ('C24','C25','S31','S32','S33','S36','S37');
