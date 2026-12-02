-- Restore the project placement of a normalized universal task import made before
-- the importer used its destination project as the task area. Run on a backup
-- copy first. Input: psql -v receipt_id=<receipt UUID> -f recover-universal-tasks.sql
-- The package, task IDs, record numbers, source content and conflict history are retained.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE repair_input ON COMMIT DROP AS
SELECT r.organization_id, r.project_id, a.id AS area_id, r.id AS receipt_id
FROM ingest.receipt r
JOIN connect.source_instance i ON i.organization_id = r.organization_id
 AND i.id = r.source_instance_id AND i.provider = 'universal'
JOIN normalize.source_object a ON a.organization_id = r.organization_id AND a.instance_id = i.id
 AND a.object_kind = 'tracker_project' AND a.native_ns = '' AND a.native_id = r.project_id::text
WHERE r.id = :'receipt_id'::uuid AND r.channel = 'import' AND r.schema_id = 'tasks'
 AND r.manifest->'area'->>'native_id' = r.project_id::text AND r.accepted_count > 0;

DO $$
DECLARE
    dest repair_input;
    seq bigint;
    changed integer;
    added integer;
BEGIN
    SELECT * INTO STRICT dest FROM repair_input;
    PERFORM 1 FROM org.organization WHERE organization_id = dest.organization_id FOR UPDATE;
    SELECT last_seq INTO STRICT seq FROM platform.org_clock WHERE organization_id = dest.organization_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM org.project_area WHERE organization_id = dest.organization_id
               AND area_id = dest.area_id AND project_id <> dest.project_id AND superseded_seq IS NULL) THEN
        RAISE EXCEPTION 'Destination area has an explicit mapping to another project';
    END IF;
    CREATE TEMP TABLE repairs ON COMMIT DROP AS
        SELECT v.id, v.task_id, v.area_id, v.created_src_at
        FROM normalize.task_version v
        JOIN normalize.source_object t ON t.organization_id = v.organization_id AND t.id = v.task_id
        JOIN normalize.source_object a ON a.organization_id = t.organization_id AND a.id = dest.area_id
        WHERE v.organization_id = dest.organization_id AND v.receipt_id = dest.receipt_id
          AND t.instance_id = a.instance_id AND t.native_ns = dest.project_id::text
          AND v.superseded_seq IS NULL AND v.area_id <> dest.area_id AND t.current_area_id = v.area_id;
    UPDATE normalize.task_version v SET area_id = dest.area_id FROM repairs r
        WHERE v.organization_id = dest.organization_id AND v.id = r.id;
    GET DIAGNOSTICS changed = ROW_COUNT;
    UPDATE normalize.source_object t SET current_area_id = dest.area_id FROM repairs r
        WHERE t.organization_id = dest.organization_id AND t.id = r.task_id;
    IF NOT EXISTS (SELECT 1 FROM normalize.task_version WHERE organization_id = dest.organization_id
                   AND receipt_id = dest.receipt_id AND area_id = dest.area_id AND superseded_seq IS NULL) THEN
        RAISE EXCEPTION 'No current task versions from this receipt in the destination';
    END IF;
    INSERT INTO org.project_area (organization_id, project_id, area_id, valid, known_seq)
        SELECT dest.organization_id, dest.project_id, dest.area_id, tstzrange(now(), NULL, '[)'), seq + 1
        WHERE NOT EXISTS (SELECT 1 FROM org.project_area WHERE organization_id = dest.organization_id
            AND project_id = dest.project_id AND area_id = dest.area_id AND superseded_seq IS NULL AND valid @> now());
    GET DIAGNOSTICS added = ROW_COUNT;
    IF added > 0 THEN
        UPDATE org.organization SET structure_version = structure_version + 1 WHERE organization_id = dest.organization_id;
    END IF;
    IF changed > 0 OR added > 0 THEN
        UPDATE platform.org_clock SET last_seq = seq + 1 WHERE organization_id = dest.organization_id;
        INSERT INTO normalize.area_change (organization_id, area_id, known_seq, earliest_event_time, fact_kinds, recorded_at)
            SELECT dest.organization_id, area_id, seq + 1, MIN(created_src_at), ARRAY['task'], now()
            FROM (SELECT area_id, created_src_at FROM repairs UNION ALL SELECT dest.area_id, created_src_at FROM repairs) areas
            GROUP BY area_id;
        UPDATE normalize.area SET last_change_seq = seq + 1 WHERE organization_id = dest.organization_id
            AND area_id IN (SELECT area_id FROM repairs UNION SELECT dest.area_id);
    END IF;
    RAISE NOTICE 'Recovered % task placements, added % project links', changed, added;
END $$;
COMMIT;
