-- name: InsertInstance :exec
INSERT INTO connect.source_instance (organization_id, provider, instance_key)
VALUES ($1, $2, $3)
ON CONFLICT (organization_id, provider, instance_key) DO NOTHING;

-- name: FindInstanceByKey :one
SELECT * FROM connect.source_instance
WHERE organization_id = $1 AND provider = $2 AND instance_key = $3;

-- name: GetInstance :one
SELECT * FROM connect.source_instance WHERE organization_id = $1 AND id = $2;

-- name: InsertConnection :exec
INSERT INTO connect.connection (organization_id, id, instance_id, name, adapter_kind, adapter_url, adapter_key_enc,
    key_version, contract_version, access_mode, status, row_version, credentials_set_at, sync_paused, created_by, created_at, pull_request_field)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'draft', 1, $11, false, $12, $13, $14);

-- name: GetConnection :one
SELECT c.*, i.provider
FROM connect.connection c
JOIN connect.source_instance i ON i.organization_id = c.organization_id AND i.id = c.instance_id
WHERE c.organization_id = $1 AND c.id = $2;

-- name: PauseConnection :exec
UPDATE connect.connection SET paused_until = GREATEST(paused_until, sqlc.arg(until)::timestamptz)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id);

-- name: MarkAccessLost :execrows
UPDATE connect.connection SET status = 'access_lost', access_lost_at = sqlc.arg(at)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id) AND status = 'active';

-- name: InsertScope :one
INSERT INTO connect.connection_scope (organization_id, connection_id, instance_id, scope_kind, native_scope_id,
    display_name, history_from, repository_scope_id, status, added_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)
RETURNING id;

-- name: ListScopes :many
SELECT * FROM connect.connection_scope
WHERE organization_id = $1 AND connection_id = $2
ORDER BY added_at, id;

-- name: SetScopeArea :execrows
UPDATE connect.connection_scope SET area_id = sqlc.arg(area_id)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id)
    AND (area_id IS NULL OR area_id = sqlc.arg(area_id));

-- name: ListCapabilities :many
SELECT capability, state, reason_code, checked_at, source_version FROM connect.capability
WHERE organization_id = $1 AND connection_id = $2
ORDER BY capability;

-- name: LockConnection :one
SELECT c.*, i.provider
FROM connect.connection c
JOIN connect.source_instance i ON i.organization_id = c.organization_id AND i.id = c.instance_id
WHERE c.organization_id = $1 AND c.id = $2
FOR UPDATE OF c;

-- name: PageConnections :many
SELECT c.*, i.provider
FROM connect.connection c
JOIN connect.source_instance i ON i.organization_id = c.organization_id AND i.id = c.instance_id
WHERE c.organization_id = sqlc.arg(organization_id)
    AND (sqlc.arg(status)::text = '' OR c.status = sqlc.arg(status)::text)
    AND (NOT sqlc.arg(has_cursor)::bool OR (c.created_at, c.id) < (sqlc.arg(after_time)::timestamptz, sqlc.arg(after_id)::uuid))
ORDER BY c.created_at DESC, c.id DESC
LIMIT sqlc.arg(page_limit);

-- name: SaveConnection :exec
UPDATE connect.connection SET
    instance_id = sqlc.arg(instance_id), name = sqlc.arg(name), adapter_url = sqlc.narg(adapter_url),
    adapter_key_enc = sqlc.narg(adapter_key_enc), key_version = sqlc.narg(key_version),
    contract_version = sqlc.arg(contract_version), access_mode = sqlc.arg(access_mode), status = sqlc.arg(status),
    access_lost_at = sqlc.narg(access_lost_at), credentials_set_at = sqlc.narg(credentials_set_at),
    credential_expires_at = sqlc.narg(credential_expires_at), sync_paused = sqlc.arg(sync_paused), row_version = sqlc.arg(row_version),
    activated_probe_id = sqlc.narg(activated_probe_id), activated_row_version = sqlc.narg(activated_row_version),
    pull_request_field = sqlc.arg(pull_request_field), deleted_at = sqlc.narg(deleted_at)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id);

-- name: ScopesOf :many
SELECT * FROM connect.connection_scope
WHERE organization_id = sqlc.arg(organization_id) AND connection_id = ANY(sqlc.arg(connection_ids)::uuid[])
ORDER BY connection_id, added_at, id;

-- name: RemoveScope :exec
UPDATE connect.connection_scope SET status = 'removed', removed_at = sqlc.arg(at)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id) AND status = 'active';

-- name: RemoveConnectionScopes :exec
UPDATE connect.connection_scope SET status = 'removed', removed_at = sqlc.arg(at)
WHERE organization_id = sqlc.arg(organization_id) AND connection_id = sqlc.arg(connection_id) AND status = 'active';

-- name: SetScopeHistory :exec
UPDATE connect.connection_scope SET history_from = sqlc.narg(history_from)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id);

-- name: CapabilitiesOf :many
SELECT connection_id, capability, state, reason_code, checked_at, source_version FROM connect.capability
WHERE organization_id = sqlc.arg(organization_id) AND connection_id = ANY(sqlc.arg(connection_ids)::uuid[])
ORDER BY connection_id, capability;

-- name: DeleteCapabilities :exec
DELETE FROM connect.capability WHERE organization_id = $1 AND connection_id = $2;

-- name: InsertCapability :exec
INSERT INTO connect.capability (organization_id, connection_id, capability, state, reason_code, checked_at, source_version)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: SetInstanceBaseURL :exec
UPDATE connect.source_instance SET base_url = sqlc.arg(base_url)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id) AND base_url IS NULL;

-- name: VerifyInstance :exec
UPDATE connect.source_instance SET base_url = sqlc.arg(base_url), edition = sqlc.narg(edition),
    source_version = sqlc.narg(source_version), verified_at = sqlc.arg(verified_at)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id);

-- name: RunningProbe :one
SELECT * FROM connect.probe
WHERE organization_id = $1 AND connection_id = $2 AND status IN ('pending', 'running');

-- name: InsertProbe :one
INSERT INTO connect.probe (organization_id, connection_id, configuration_version, status, started_at, capabilities)
VALUES ($1, $2, $3, 'pending', $4, '[]')
RETURNING *;

-- name: GetProbe :one
SELECT * FROM connect.probe WHERE organization_id = $1 AND connection_id = $2 AND id = $3;

-- name: LatestProbe :one
SELECT * FROM connect.probe WHERE organization_id = $1 AND connection_id = $2
ORDER BY started_at DESC, id DESC
LIMIT 1;

-- name: StartProbeRun :execrows
UPDATE connect.probe SET status = 'running'
WHERE organization_id = $1 AND id = $2 AND status IN ('pending', 'running');

-- name: FinishProbe :exec
UPDATE connect.probe SET status = sqlc.arg(status), finished_at = sqlc.arg(finished_at),
    instance_key = sqlc.narg(instance_key), edition = sqlc.narg(edition), source_version = sqlc.narg(source_version),
    contract_version = sqlc.narg(contract_version), access_mode = sqlc.narg(access_mode),
    capabilities = sqlc.arg(capabilities), reason_code = sqlc.narg(reason_code)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id) AND status IN ('pending', 'running');

-- name: AreaSources :many
SELECT s.area_id::uuid AS area_id, s.connection_id, s.instance_id, s.scope_kind, s.native_scope_id, s.status AS scope_status,
    c.status AS connection_status, c.paused_until, c.access_mode, s.id AS scope_id, s.history_from, s.component_manifest_discovery,
    EXISTS (SELECT 1 FROM connect.source_instance gh
        WHERE gh.organization_id = c.organization_id AND gh.id = c.instance_id
          AND gh.provider = 'github' AND gh.instance_key = 'https://github.com' AND gh.verified_at IS NOT NULL
          AND c.adapter_kind = 'builtin' AND c.access_mode = 'service_account'
          AND s.scope_kind = 'repository') AS can_check_public_github,
    EXISTS (SELECT 1 FROM connect.capability cap
        JOIN connect.source_instance src ON src.organization_id = c.organization_id AND src.id = c.instance_id
        WHERE cap.organization_id = c.organization_id AND cap.connection_id = c.id AND src.provider = 'github'
          AND cap.capability = 'write_mr_comment' AND cap.state = 'missing'
          AND cap.reason_code = 'write_permission_missing'
          AND (c.credentials_set_at IS NULL OR cap.checked_at >= c.credentials_set_at)) AS comment_write_blocked
FROM connect.connection_scope s
JOIN connect.connection c ON c.organization_id = s.organization_id AND c.id = s.connection_id
WHERE s.organization_id = sqlc.arg(organization_id) AND s.area_id = ANY (sqlc.arg(area_ids)::uuid[])
ORDER BY s.area_id, s.added_at DESC, s.id;

-- name: PageSourceAreas :many
SELECT s.area_id::uuid AS area_id, s.scope_kind,
    CASE WHEN s.scope_kind = 'repository'
        THEN COALESCE(NULLIF(repo.path, ''), NULLIF(repo.name, ''), s.display_name) || ' · ' || c.name
        ELSE s.display_name END::text AS display_name,
    s.connection_id, s.component_manifest_discovery
FROM connect.connection_scope s
JOIN connect.connection c ON c.organization_id = s.organization_id AND c.id = s.connection_id
LEFT JOIN normalize.repository_version repo
    ON s.scope_kind = 'repository' AND repo.organization_id = s.organization_id
    AND repo.repository_id = s.area_id AND repo.superseded_seq IS NULL
WHERE s.organization_id = sqlc.arg(organization_id) AND s.status = 'active' AND c.status = 'active'
    AND s.area_id IS NOT NULL
    AND (sqlc.narg(scope_kind)::text IS NULL OR s.scope_kind = sqlc.narg(scope_kind)::text)
    AND (sqlc.narg(connection_id)::uuid IS NULL OR s.connection_id = sqlc.narg(connection_id)::uuid)
    AND (sqlc.narg(after)::uuid IS NULL OR s.area_id > sqlc.narg(after)::uuid)
ORDER BY s.area_id
LIMIT sqlc.arg(row_limit);

-- name: PurgeProbes :execrows
DELETE FROM connect.probe AS d WHERE d.organization_id = sqlc.arg(organization_id) AND d.id IN (
    SELECT p.id FROM connect.probe p
    WHERE p.organization_id = sqlc.arg(organization_id) AND p.finished_at <= sqlc.arg(before)
        AND NOT EXISTS (SELECT 1 FROM connect.connection c
            WHERE c.organization_id = p.organization_id AND c.id = p.connection_id AND c.activated_probe_id = p.id)
    LIMIT sqlc.arg(batch_limit));

-- name: SourceConnections :many
SELECT c.id, c.name, c.status, c.access_mode, i.provider,
    COALESCE(array_agg(s.area_id) FILTER (WHERE s.area_id IS NOT NULL), '{}'::uuid[])::uuid[] AS area_ids
FROM connect.connection c
JOIN connect.source_instance i ON i.organization_id = c.organization_id AND i.id = c.instance_id
LEFT JOIN connect.connection_scope s ON s.organization_id = c.organization_id AND s.connection_id = c.id AND s.status = 'active'
WHERE c.organization_id = $1 AND c.status <> 'deleted'
GROUP BY c.id, c.organization_id, i.provider
ORDER BY c.id;

-- name: GetWebhookRoute :one
SELECT id, organization_id, connection_id FROM connect.webhook_route WHERE id = $1 AND revoked_at IS NULL;

-- name: WebhookRoutes :many
SELECT id, connection_id FROM connect.webhook_route
WHERE organization_id = $1 AND connection_id = ANY($2::uuid[]) AND revoked_at IS NULL;

-- name: EnsureWebhookRoute :exec
INSERT INTO connect.webhook_route (organization_id, connection_id, created_at) VALUES ($1, $2, $3)
ON CONFLICT (organization_id, connection_id) WHERE revoked_at IS NULL DO NOTHING;

-- name: RevokeWebhookRoutes :exec
UPDATE connect.webhook_route SET revoked_at = $3 WHERE organization_id = $1 AND connection_id = $2 AND revoked_at IS NULL;


-- name: SetManifestScopes :exec
UPDATE connect.connection_scope
SET component_manifest_discovery = (status = 'active' AND scope_kind = 'repository' AND native_scope_id = ANY(sqlc.arg(native_ids)::text[]))
WHERE organization_id = sqlc.arg(organization_id) AND connection_id = sqlc.arg(connection_id);
