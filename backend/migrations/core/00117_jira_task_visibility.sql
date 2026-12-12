-- +goose Up
-- Jira can change issue security between collections. Check each task from a
-- connected Jira area at read time, including old and imported snapshots.
CREATE VIEW normalize.object_visibility WITH (security_invoker = true) AS
SELECT o.organization_id, o.id, o.instance_id, o.current_area_id, o.object_kind,
       o.native_ns, o.native_id, o.deleted_at,
       (o.restricted OR (o.object_kind = 'task' AND EXISTS (
           SELECT 1
           FROM connect.connection_scope s
           JOIN connect.connection c ON (c.organization_id, c.id) = (s.organization_id, s.connection_id)
           JOIN connect.source_instance i ON (i.organization_id, i.id) = (s.organization_id, s.instance_id)
           WHERE (s.organization_id, s.area_id) = (o.organization_id, o.current_area_id)
             AND i.provider = 'jira_cloud' AND c.adapter_kind = 'builtin'
       ))) AS restricted
FROM normalize.source_object o;
GRANT SELECT ON normalize.object_visibility TO craftpulse_app;

-- +goose Down
DROP VIEW normalize.object_visibility;
