-- name: LockRootWrites :exec
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg(organization_id)::uuid::text, 161));

-- name: LatestRootSet :one
SELECT * FROM docs.root_set WHERE organization_id = $1 AND service_id = $2 ORDER BY version_no DESC LIMIT 1;

-- name: RootSetByConfirmation :one
SELECT sqlc.embed(s), c.actor_user_id FROM docs.root_set s
JOIN docs.root_confirmation c USING (organization_id, service_id, version_no)
WHERE c.organization_id = $1 AND c.confirmation_id = $2;

-- name: RootsAt :many
SELECT * FROM docs.root WHERE organization_id = $1 AND service_id = $2
    AND known_seq <= $3 AND (superseded_seq IS NULL OR superseded_seq > $3)
ORDER BY area_id, path_prefix;

-- name: InsertRootSet :exec
INSERT INTO docs.root_set (organization_id, service_id, version_no, known_seq, content_hash, confirmed_by, confirmed_at, confirmation_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: SupersedeRoots :exec
UPDATE docs.root SET superseded_seq = $3, superseded_at = $4
WHERE organization_id = $1 AND service_id = $2 AND superseded_seq IS NULL
    AND id <> ALL(sqlc.arg(keep_ids)::uuid[]);

-- name: InsertRoot :exec
INSERT INTO docs.root (organization_id, id, service_id, area_id, path_prefix, profile_id, owner_person_id, audience,
    known_seq, confirmed_by, confirmed_at, confirmation_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);

-- name: RememberRootConfirmation :exec
INSERT INTO docs.root_confirmation (organization_id, confirmation_id, service_id, version_no, actor_user_id, created_at)
VALUES ($1, $2, $3, $4, $5, $6);

-- name: CurrentAreaRoots :many
SELECT * FROM docs.root WHERE organization_id = sqlc.arg(organization_id) AND area_id = ANY(sqlc.arg(area_ids)::uuid[]) AND superseded_seq IS NULL
ORDER BY area_id, path_prefix, id;

-- name: ProjectRoots :many
SELECT sqlc.embed(r), s.name AS service_name
FROM docs.root r
JOIN org.service s ON (s.organization_id, s.id) = (r.organization_id, r.service_id)
WHERE r.organization_id = sqlc.arg(organization_id)
    AND r.service_id = ANY(sqlc.arg(service_ids)::uuid[])
    AND s.status = 'active' AND r.superseded_seq IS NULL
    AND EXISTS (
        SELECT 1 FROM org.project_area a
        WHERE (a.organization_id, a.area_id) = (r.organization_id, r.area_id)
            AND a.project_id = sqlc.arg(project_id)
            AND a.superseded_seq IS NULL AND a.valid @> sqlc.arg(at)::timestamptz
    )
ORDER BY s.name, s.id, r.area_id, r.path_prefix, r.id;
