package cloud

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// IndexDocuments runs in the baseline preparation transaction. A late retry
// cannot roll the catalogue back to an older branch head.
func (r *Repo) IndexDocuments(ctx context.Context, j Job, paths map[string]string) error {
	if j.Reason != "default" && j.Reason != "manual" {
		return nil
	}
	db := postgres.Conn(ctx, r.pool)
	payload, err := json.Marshal(paths)
	if err != nil {
		return err
	}
	tag, err := db.Exec(ctx, `
 UPDATE change.cloud_source SET document_run_id=$4, document_paths=$5::jsonb
 WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3
 AND (document_run_id IS NULL OR document_run_id<$4)`, j.Org, j.Project, j.Scope, j.ID, payload)
	if err != nil {
		return fmt.Errorf("cloud: store document index: %w", err)
	}
	if tag.RowsAffected() == 0 || len(paths) == 0 {
		return nil
	}
	seq, err := r.clock.NextSeq(ctx, j.Org)
	if err != nil {
		return err
	}
	// Use the same repository namespace and path as normalized check reports.
	_, err = db.Exec(ctx, `
 INSERT INTO normalize.source_object(organization_id,instance_id,object_kind,native_ns,native_id,identity_quality,first_known_seq,current_area_id,restricted)
 SELECT a.organization_id,a.instance_id,'document',a.native_id,p.path,'stable',$4,a.id,false
 FROM normalize.source_object a CROSS JOIN jsonb_object_keys($3::jsonb) p(path)
 WHERE a.organization_id=$1 AND a.id=$2 AND a.object_kind='repository'
 ORDER BY p.path
 ON CONFLICT (organization_id,instance_id,object_kind,native_ns,native_id) DO NOTHING`, j.Org, j.Area, payload, seq)
	if err != nil {
		return fmt.Errorf("cloud: register documents: %w", err)
	}
	return nil
}
