package ingest

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) CurrentGitDocuments(ctx context.Context, org entity.ID, scope *entity.ConnectionScope, ids []string) (map[entity.ObjectKey]entity.SyncObjectVersion, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, _currentGitDocuments, org, scope.ID, scope.InstanceID, scope.NativeScopeID, ids)
	if err != nil {
		return nil, fmt.Errorf("ingest: query current Git documents: %w", err)
	}
	var id, revision string
	out := make(map[entity.ObjectKey]entity.SyncObjectVersion, len(ids))
	_, err = pgx.ForEachRow(rows, []any{&id, &revision}, func() error {
		key := entity.ObjectKey{ObjectKind: string(entity.ObjectDocument), NativeNS: scope.NativeScopeID, NativeID: id}
		out[key] = entity.SyncObjectVersion{Revision: revision}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("ingest: scan current Git documents: %w", err)
	}
	return out, nil
}

// A duplicate receipt can be the latest observation of a document.
const _currentGitDocuments = `
SELECT DISTINCT ON (rec.native_id) rec.native_id, rec.source_revision
FROM ingest.receipt r
JOIN ingest.record rec ON rec.organization_id = r.organization_id AND rec.receipt_id = COALESCE(r.duplicate_of, r.id)
LEFT JOIN ingest.record first ON first.organization_id = rec.organization_id AND first.receipt_id = rec.first_receipt_id
    AND first.record_no = rec.first_record_no
WHERE r.organization_id = $1 AND r.scope_id = $2 AND r.channel = 'sync' AND r.schema_id = 'documents'
    AND r.status IN ('accepted', 'partial', 'duplicate')
    AND rec.instance_id = $3 AND rec.record_kind = 'document' AND rec.native_ns = $4
    AND rec.native_id = ANY($5::text[]) AND rec.deleted_at IS NULL
    AND (rec.outcome = 'accepted' OR (rec.outcome = 'replay' AND first.outcome = 'accepted' AND first.deleted_at IS NULL))
ORDER BY rec.native_id, r.received_at DESC, r.id DESC, rec.record_no DESC
`
