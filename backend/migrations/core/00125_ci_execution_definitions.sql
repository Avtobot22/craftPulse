-- +goose Up
-- Old points and saved views keep their original definitions.
INSERT INTO calc.definition (metric_id, definition_version, unit, catalog_ref, parameters)
SELECT metric_id, 2, unit, catalog_ref,
       parameters || '{"cohort":"run_finished_at","exclude_skipped":true}'::jsonb ||
       CASE WHEN metric_id IN ('I04','I13')
            THEN '{"github_retry":"previous_job_execution_in_complete_history"}'::jsonb
            ELSE '{}'::jsonb END
FROM calc.definition
WHERE metric_id IN ('I04','I12','I13') AND definition_version = 1;

-- +goose Down
DELETE FROM calc.definition WHERE metric_id IN ('I04','I12','I13') AND definition_version = 2;
