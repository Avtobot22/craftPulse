\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT set_config('craftpulse.org_id', :'organization', true) AS acceptance_org \gset
SET LOCAL TIME ZONE 'UTC';

WITH objects AS (
    SELECT o.*
    FROM normalize.source_object AS o
    JOIN normalize.source_object AS area
        ON (area.organization_id, area.id) = (o.organization_id, o.current_area_id)
    WHERE o.organization_id = :'organization'::uuid AND o.instance_id = :'instance'::uuid
        AND area.instance_id = o.instance_id AND area.native_id = :'project'
        AND area.object_kind IN ('repository', 'ci_project') AND o.deleted_at IS NULL
), facts AS (
    SELECT o.object_kind AS kind, o.native_ns, o.native_id, o.id AS entity_id,
        jsonb_build_object('head_sha', v.head_sha, 'state', v.state, 'draft', v.draft,
                           'opened_at', v.opened_at) AS value
    FROM objects AS o
    JOIN normalize.mr_version AS v
        ON (v.organization_id, v.mr_id) = (o.organization_id, o.id)
    WHERE v.superseded_seq IS NULL
    UNION ALL
    SELECT 'mr_revision', o.native_id, v.revision_key, v.id,
        jsonb_build_object('head_sha', v.head_sha, 'created_at', v.created_at)
    FROM objects AS o
    JOIN normalize.mr_revision AS v
        ON (v.organization_id, v.mr_id) = (o.organization_id, o.id)
    WHERE v.superseded_seq IS NULL
    UNION ALL
    SELECT 'mr_event', o.native_id, v.event_key, v.id,
        jsonb_build_object('event_kind', v.event_kind, 'event_time', v.event_time)
    FROM objects AS o
    JOIN normalize.mr_event AS v
        ON (v.organization_id, v.mr_id) = (o.organization_id, o.id)
    WHERE v.superseded_seq IS NULL
    UNION ALL
    SELECT o.object_kind, o.native_ns, o.native_id, o.id,
        jsonb_build_object('sha', v.sha, 'native_status', v.native_status,
                           'started_at', v.started_at, 'finished_at', v.finished_at)
    FROM objects AS o
    JOIN normalize.ci_run_version AS v
        ON (v.organization_id, v.run_id) = (o.organization_id, o.id)
    WHERE v.superseded_seq IS NULL
    UNION ALL
    SELECT attempt.object_kind, attempt.native_ns, attempt.native_id, attempt.id,
        jsonb_build_object('run_native_id', run.native_id, 'job_key', v.job_key,
                           'config_fingerprint', encode(v.config_fingerprint, 'hex'),
                           'attempt_no', v.attempt_no, 'native_status', v.native_status,
                           'started_at', v.started_at, 'finished_at', v.finished_at)
    FROM objects AS run
    JOIN normalize.ci_attempt_version AS v
        ON (v.organization_id, v.run_id) = (run.organization_id, run.id)
    JOIN normalize.source_object AS attempt
        ON (attempt.organization_id, attempt.id) = (v.organization_id, v.attempt_id)
    WHERE v.superseded_seq IS NULL AND attempt.deleted_at IS NULL
)
SELECT coalesce(jsonb_agg(to_jsonb(facts) ORDER BY kind, native_ns, native_id), '[]'::jsonb)
FROM facts;
COMMIT;
