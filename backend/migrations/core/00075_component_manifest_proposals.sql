-- +goose Up
ALTER TABLE connect.connection_scope ADD COLUMN component_manifest_discovery boolean NOT NULL DEFAULT false;

ALTER TABLE connect.capability
    DROP CONSTRAINT capability_capability_check,
    ADD CONSTRAINT capability_capability_check CHECK (capability IN (
        'read_current', 'read_status_history', 'read_field_history', 'read_resolution_history', 'read_sprint_history',
        'read_links', 'read_permissions', 'read_deletions', 'write_mr_comment', 'write_tracker_issue', 'webhook',
        'read_branch_analysis', 'read_mr_analysis', 'read_component_manifests'
    ));

ALTER TABLE org.component
    ADD COLUMN manifest_path text NOT NULL DEFAULT '',
    ADD COLUMN manifest_revision text NOT NULL DEFAULT '',
    ADD COLUMN manifest_blob text NOT NULL DEFAULT '',
    ADD CONSTRAINT component_manifest_evidence CHECK (
        (manifest_path = '' AND manifest_revision = '' AND manifest_blob = '') OR
        (origin = 'manifest' AND octet_length(manifest_path) BETWEEN 1 AND 1024 AND
         manifest_revision ~ '^([0-9a-f]{40}|[0-9a-f]{64})$' AND manifest_blob ~ '^([0-9a-f]{40}|[0-9a-f]{64})$')
    );

-- +goose Down
ALTER TABLE connect.connection_scope DROP COLUMN component_manifest_discovery;

ALTER TABLE org.component DROP CONSTRAINT component_manifest_evidence,
    DROP COLUMN manifest_path, DROP COLUMN manifest_revision, DROP COLUMN manifest_blob;
-- Remove the new capability from completed probes before they can be used to activate a connection.
UPDATE connect.probe
SET capabilities = jsonb_path_query_array(
    capabilities, '$[*] ? (@.capability != "read_component_manifests")'
)
WHERE capabilities @> '[{"capability":"read_component_manifests"}]';
DELETE FROM connect.capability WHERE capability = 'read_component_manifests';

ALTER TABLE connect.capability
    DROP CONSTRAINT capability_capability_check,
    ADD CONSTRAINT capability_capability_check CHECK (capability IN (
        'read_current', 'read_status_history', 'read_field_history', 'read_resolution_history', 'read_sprint_history',
        'read_links', 'read_permissions', 'read_deletions', 'write_mr_comment', 'write_tracker_issue', 'webhook', 'read_branch_analysis', 'read_mr_analysis'
    ));
