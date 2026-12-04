-- +goose Up
UPDATE calc.definition AS d SET parameters = jsonb_build_object(
    'input_types', jsonb_build_array('definition', 'production_observations', 'production_service_bindings'),
    'contribution_objects', evidence.objects
)
FROM (VALUES
    ('I37', jsonb_build_array('deployment', 'utc_window')),
    ('I38', jsonb_build_array('deployment', 'deployment.changes')),
    ('I39', jsonb_build_array('deployment', 'incident.confirmed_deployment')),
    ('I40', jsonb_build_array('incident', 'incident.confirmed_deployment')),
    ('I41', jsonb_build_array('deployment', 'deployment.rework_incident')),
    ('I42', jsonb_build_array('deployment', 'deployment.rolled_back')),
    ('I43', jsonb_build_array('deployment', 'deployment.checks_evidence_url')),
    ('I46', jsonb_build_array('deployment', 'incident.confirmed_deployment'))
) AS evidence(metric_id, objects)
WHERE d.definition_version = 1 AND d.metric_id = evidence.metric_id;

-- +goose Down
UPDATE calc.definition SET parameters = '{}' WHERE definition_version = 1 AND metric_id IN ('I37','I38','I39','I40','I41','I42','I43','I46');
