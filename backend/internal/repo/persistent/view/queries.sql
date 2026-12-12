-- name: CreateOperation :one
INSERT INTO view.operation (organization_id, id, requested_by, kind, resource_kind, resource_id, action, parameters, request_hash, status,
    created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'queued', $10, $10)
ON CONFLICT DO NOTHING
RETURNING id;

-- name: ActiveOperation :one
SELECT * FROM view.operation
WHERE organization_id = $1 AND requested_by = $2 AND kind = $3 AND resource_kind = $4 AND resource_id = $5
    AND status IN ('queued', 'running')
    AND coalesce(kind = 'sync_run' AND parameters->>'data_kind' = 'ci', false)
        = coalesce(kind = 'sync_run' AND sqlc.arg(parameters)::jsonb->>'data_kind' = 'ci', false)
FOR UPDATE;

-- name: GetOperation :one
SELECT * FROM view.operation WHERE organization_id = $1 AND id = $2;

-- name: UpdateOperation :exec
UPDATE view.operation SET status = sqlc.arg(status), updated_at = sqlc.arg(updated_at), completed_at = sqlc.narg(completed_at),
    result_uri = sqlc.narg(result_uri), error_code = sqlc.narg(error_code), correlation_id = sqlc.narg(correlation_id)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id) AND status IN ('queued', 'running');

-- name: PurgeOperations :execrows
DELETE FROM view.operation AS d WHERE d.organization_id = sqlc.arg(organization_id) AND d.id IN (
    SELECT o.id FROM view.operation o WHERE o.organization_id = sqlc.arg(organization_id) AND o.completed_at <= sqlc.arg(before)
    LIMIT sqlc.arg(batch_limit));
