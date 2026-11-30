-- name: SaveReceipt :exec
INSERT INTO ingest.receipt (organization_id, id, channel, connection_id, scope_id, project_id, upload_token_id, requested_by,
    source_instance_id, received_at, status, duplicate_of, schema_id, schema_version, package_hash, object_key, quarantine_key,
    record_count, accepted_count, rejected_count, reason_code, manifest, redaction_count, redaction_rules_hash)
VALUES (sqlc.arg(organization_id), sqlc.arg(id), sqlc.arg(channel), sqlc.narg(connection_id), sqlc.narg(scope_id),
    sqlc.narg(project_id), sqlc.narg(upload_token_id), sqlc.narg(requested_by), sqlc.narg(source_instance_id),
    sqlc.arg(received_at), sqlc.arg(status), sqlc.narg(duplicate_of), sqlc.narg(schema_id), sqlc.narg(schema_version),
    sqlc.narg(package_hash), sqlc.narg(object_key), sqlc.narg(quarantine_key), sqlc.arg(record_count),
    sqlc.arg(accepted_count), sqlc.arg(rejected_count), sqlc.narg(reason_code), sqlc.narg(manifest), sqlc.arg(redaction_count),sqlc.arg(redaction_rules_hash))
ON CONFLICT (organization_id, id) DO UPDATE SET
    source_instance_id = EXCLUDED.source_instance_id, status = EXCLUDED.status, duplicate_of = EXCLUDED.duplicate_of,
    schema_id = EXCLUDED.schema_id, schema_version = EXCLUDED.schema_version, package_hash = EXCLUDED.package_hash,
    object_key = EXCLUDED.object_key, record_count = EXCLUDED.record_count, accepted_count = EXCLUDED.accepted_count,
    rejected_count = EXCLUDED.rejected_count, reason_code = EXCLUDED.reason_code, manifest = EXCLUDED.manifest,
    redaction_count=EXCLUDED.redaction_count,redaction_rules_hash=EXCLUDED.redaction_rules_hash;

-- name: GetReceipt :one
SELECT * FROM ingest.receipt WHERE organization_id = $1 AND id = $2;

-- name: LockReceipt :one
SELECT * FROM ingest.receipt WHERE organization_id = $1 AND id = $2 FOR UPDATE;

-- name: FirstReceiptOfHash :one
SELECT r.id FROM ingest.receipt r
WHERE r.organization_id = $1 AND r.package_hash = $2 AND r.status IN ('accepted', 'partial')
    AND (sqlc.narg(import_project)::uuid IS NULL OR (r.channel = 'import' AND r.project_id = sqlc.narg(import_project)::uuid))
    AND r.reason_code IS DISTINCT FROM 'outside_scope'
    AND NOT EXISTS (
        SELECT 1 FROM ingest.record rec
        WHERE rec.organization_id = r.organization_id AND rec.receipt_id = r.id
            AND rec.outcome = 'rejected' AND rec.reason_code = 'outside_scope'
    )
    AND COALESCE((
        SELECT jsonb_object_agg(rec.record_no, jsonb_build_array(
            COALESCE(rec.record_class, ''), COALESCE(rec.record_kind, ''), rec.payload_schema,
            rec.native_ns, COALESCE(rec.native_id, ''), rec.reason_code))
        FROM ingest.record rec
        WHERE rec.organization_id = r.organization_id AND rec.receipt_id = r.id
            AND rec.outcome = 'rejected' AND rec.content_hash IS NULL AND rec.reason_code <> 'outside_scope'
    ), '{}'::jsonb) = sqlc.arg(rejections)::jsonb
ORDER BY r.received_at, r.id
LIMIT 1;

-- name: LockPackageHash :exec
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg(organization_id)::text || encode(sqlc.arg(package_hash)::bytea, 'hex'), 0));

-- name: AcceptRecord :batchone
INSERT INTO ingest.record (organization_id, receipt_id, record_no, record_class, record_kind, payload_schema, instance_id,
    native_ns, native_id, source_revision, content_hash, outcome)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'accepted')
ON CONFLICT (organization_id, instance_id, record_kind, native_ns, native_id, source_revision, payload_schema)
    WHERE outcome = 'accepted' DO NOTHING
RETURNING record_no;

-- name: AcceptedRecord :batchone
SELECT receipt_id, record_no, content_hash FROM ingest.record
WHERE organization_id = $1 AND instance_id = $2 AND record_kind = $3 AND native_ns = $4 AND native_id = $5
    AND source_revision = $6 AND payload_schema = $7 AND outcome = 'accepted';

-- name: InsertRecord :batchexec
INSERT INTO ingest.record (organization_id, receipt_id, record_no, record_class, record_kind, payload_schema, instance_id,
    native_ns, native_id, source_revision, content_hash, outcome, reason_code, first_receipt_id, first_record_no)
VALUES (sqlc.arg(organization_id), sqlc.arg(receipt_id), sqlc.arg(record_no), sqlc.narg(record_class), sqlc.narg(record_kind),
    sqlc.arg(payload_schema), sqlc.narg(instance_id), sqlc.arg(native_ns), sqlc.narg(native_id), sqlc.narg(source_revision),
    sqlc.narg(content_hash), sqlc.arg(outcome), sqlc.narg(reason_code), sqlc.narg(first_receipt_id), sqlc.narg(first_record_no));

-- name: InsertConflict :batchexec
INSERT INTO ingest.conflict (organization_id, receipt_id, record_no, existing_receipt_id, existing_record_no, detected_at, status)
VALUES ($1, $2, $3, $4, $5, $6, 'open');

-- name: ListRecords :many
SELECT * FROM ingest.record WHERE organization_id = $1 AND receipt_id = $2 ORDER BY record_no;

-- name: PageReceipts :many
SELECT * FROM ingest.receipt
WHERE organization_id = sqlc.arg(organization_id)
    AND (sqlc.arg(channel)::text = '' OR channel = sqlc.arg(channel)::text)
    AND (sqlc.arg(status)::text = '' OR status = sqlc.arg(status)::text)
    AND (sqlc.narg(connection_id)::uuid IS NULL OR connection_id = sqlc.narg(connection_id)::uuid)
    AND (sqlc.narg(project_id)::uuid IS NULL OR project_id = sqlc.narg(project_id)::uuid)
    AND (NOT sqlc.arg(has_cursor)::bool OR (received_at, id) < (sqlc.arg(after_time)::timestamptz, sqlc.arg(after_id)::uuid))
ORDER BY received_at DESC, id DESC
LIMIT sqlc.arg(page_limit);

-- name: CountOutcomes :many
SELECT receipt_id, outcome, count(*)::integer AS n FROM ingest.record
WHERE organization_id = sqlc.arg(organization_id) AND receipt_id = ANY(sqlc.arg(receipt_ids)::uuid[]) AND outcome IN ('replay', 'conflict')
GROUP BY receipt_id, outcome;

-- name: PageRecords :many
SELECT * FROM ingest.record
WHERE organization_id = sqlc.arg(organization_id) AND receipt_id = sqlc.arg(receipt_id)
    AND (sqlc.arg(outcome)::text = '' OR outcome = sqlc.arg(outcome)::text)
    AND record_no > sqlc.arg(after_no)
ORDER BY record_no
LIMIT sqlc.arg(page_limit);

-- name: GetRecord :one
SELECT * FROM ingest.record WHERE organization_id = $1 AND receipt_id = $2 AND record_no = $3;

-- name: PageConflicts :many
SELECT * FROM ingest.conflict
WHERE organization_id = sqlc.arg(organization_id) AND status = sqlc.arg(status)
    AND (NOT sqlc.arg(has_cursor)::bool OR (detected_at, id) > (sqlc.arg(after_time)::timestamptz, sqlc.arg(after_id)::uuid))
ORDER BY detected_at, id
LIMIT sqlc.arg(page_limit);

-- name: LockConflict :one
SELECT * FROM ingest.conflict WHERE organization_id = $1 AND id = $2 FOR UPDATE;

-- name: ResolveConflict :exec
UPDATE ingest.conflict SET status = 'resolved', resolution = sqlc.arg(resolution), resolved_by = sqlc.arg(resolved_by),
    resolved_at = sqlc.arg(resolved_at)
WHERE organization_id = sqlc.arg(organization_id) AND id = sqlc.arg(id);

-- name: SetRecordOutcome :exec
UPDATE ingest.record SET outcome = sqlc.arg(outcome), first_receipt_id = sqlc.narg(first_receipt_id),
    first_record_no = sqlc.narg(first_record_no)
WHERE organization_id = sqlc.arg(organization_id) AND receipt_id = sqlc.arg(receipt_id) AND record_no = sqlc.arg(record_no);

-- name: FirstCIReceiptOfHash :one
SELECT r.id FROM ingest.receipt r
WHERE r.organization_id = $1 AND r.project_id = $2 AND r.id <> $3 AND r.package_hash = $4
    AND r.channel = 'ci' AND r.upload_token_id IS NOT NULL AND r.status IN ('quarantined', 'accepted', 'partial')
    AND (r.status <> 'quarantined' OR r.record_count = sqlc.arg(record_count)::integer)
    AND (r.reason_code IS DISTINCT FROM 'outside_scope' OR EXISTS (
        SELECT 1 FROM ingest.record rec
        WHERE rec.organization_id = r.organization_id AND rec.receipt_id = r.id
            AND rec.outcome = 'rejected' AND rec.reason_code = 'outside_scope' AND rec.content_hash IS NOT NULL
    ))
    AND NOT EXISTS (
        SELECT 1 FROM ingest.record rec
        WHERE rec.organization_id = r.organization_id AND rec.receipt_id = r.id
            AND rec.outcome = 'rejected' AND rec.reason_code = 'outside_scope' AND rec.content_hash IS NULL
    )
    AND COALESCE((
        SELECT jsonb_object_agg(rec.record_no, jsonb_build_array(
            COALESCE(rec.record_class, ''), COALESCE(rec.record_kind, ''), rec.payload_schema,
            rec.native_ns, COALESCE(rec.native_id, ''), rec.reason_code))
        FROM ingest.record rec
        WHERE rec.organization_id = r.organization_id AND rec.receipt_id = r.id
            AND rec.outcome = 'rejected' AND rec.content_hash IS NULL AND rec.reason_code <> 'outside_scope'
    ), '{}'::jsonb) = sqlc.arg(rejections)::jsonb
ORDER BY r.received_at, r.id LIMIT 1;

-- name: RejectAcceptedRecord :execrows
UPDATE ingest.record SET outcome = 'rejected', reason_code = sqlc.arg(reason_code)
WHERE organization_id = sqlc.arg(organization_id) AND receipt_id = sqlc.arg(receipt_id) AND record_no = sqlc.arg(record_no)
    AND outcome = 'accepted';
-- name: ActivityReceiptConnections :many
SELECT id, connection_id FROM ingest.receipt
WHERE organization_id = $1 AND id = ANY(sqlc.arg(receipt_ids)::uuid[]) AND connection_id IS NOT NULL;

-- name: ActivityTruncationManifests :many
SELECT id, scope_id, received_at, manifest FROM ingest.receipt
WHERE organization_id = $1 AND scope_id = ANY(sqlc.arg(scope_ids)::uuid[]) AND received_at <= sqlc.arg(cutoff)::timestamptz
    AND schema_id IN ('task_events', 'merge_requests')
    AND status IN ('accepted', 'partial', 'duplicate')
    AND jsonb_array_length(manifest -> 'selection' -> 'truncated') > 0
ORDER BY received_at, id;

-- name: ActivityCompleteReceipts :many
SELECT rc.id FROM ingest.receipt rc
WHERE rc.organization_id = $1 AND rc.id = ANY(sqlc.arg(receipt_ids)::uuid[])
    AND (rc.status = 'accepted' OR rc.status = 'duplicate' AND EXISTS (
        SELECT 1 FROM ingest.receipt original
        WHERE original.organization_id = rc.organization_id AND original.id = rc.duplicate_of AND original.status = 'accepted'
    ))
    AND NOT EXISTS (
        SELECT 1 FROM ingest.record rec
        WHERE rec.organization_id = rc.organization_id AND rec.receipt_id = COALESCE(rc.duplicate_of, rc.id)
            AND rec.outcome IN ('rejected', 'conflict', 'suppressed')
    );
