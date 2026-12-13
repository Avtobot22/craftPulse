// TEMP github-repair: remove this file after synchronization.
package sync

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// A manifest row is a durable once-only marker, including after a worker restart.
func (r *Repo) SeedRepair(ctx context.Context, job entity.GitHubRepair) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO sync.github_repair(organization_id,scope_id,phase,native_id)
 SELECT organization_id,id,p,''
 FROM connect.connection_scope CROSS JOIN (VALUES (1),(3)) AS phases(p)
 WHERE organization_id=$1 AND id=$2 AND connection_id=$3 AND status='active'
 ON CONFLICT DO NOTHING`, uuid.UUID(job.Org), uuid.UUID(job.Scope), uuid.UUID(job.Connection))
	return err
}

// Each phase must drain through normalization before the next one is visible.
// Expiring claims fence stale workers without keeping a transaction open during HTTP.
func (r *Repo) ClaimRepair(ctx context.Context, j *entity.GitHubRepair, now time.Time) (bool, error) {
	db := postgres.Conn(ctx, r.pool)
	// Serialize all worker replicas using the first manifest as a pacing gate.
	var allowed bool
	org, scope := uuid.UUID(j.Org), uuid.UUID(j.Scope)
	err := db.QueryRow(ctx, `SELECT (blocked_until IS NULL OR blocked_until <= $3) AND
 EXISTS (SELECT FROM platform.tenant WHERE organization_id=$1 AND status='active')
 FROM sync.github_repair WHERE organization_id=$1 AND scope_id=$2 AND phase=1 AND native_id='' FOR UPDATE`, org, scope, now).Scan(&allowed)
	if err != nil || !allowed {
		return false, err
	}
	err = db.QueryRow(ctx, `WITH work AS (
 SELECT phase,native_id FROM sync.github_repair
 WHERE organization_id=$1 AND scope_id=$2 AND (NOT finished OR waiting_receipt IS NOT NULL)
 -- A permanently missing PR must not starve unrelated Actions. Its retry
 -- remains pending, and later revisions resolve pending links on arrival.
 ORDER BY CASE WHEN phase=2 AND retries>=3 AND ready_at>$4::timestamptz AND waiting_receipt IS NULL
 THEN 5 ELSE phase END,ready_at,native_id LIMIT 1 FOR UPDATE
 )
 UPDATE sync.github_repair r SET claim=$3,ready_at=$4::timestamptz + interval '2 minutes'
 FROM work w WHERE r.organization_id=$1 AND r.scope_id=$2 AND r.phase=w.phase AND r.native_id=w.native_id
 AND r.ready_at <= $4::timestamptz
 RETURNING r.phase,r.native_id,r.cursor_state,r.retries,r.finished,r.waiting_receipt`,
		uuid.UUID(j.Org), uuid.UUID(j.Scope), uuid.UUID(j.Claim), now).Scan(&j.Phase, &j.NativeID, &j.Cursor, &j.Retry, &j.Finished, &j.Waiting)
	if err == nil {
		_, err = db.Exec(ctx, `UPDATE sync.github_repair SET blocked_until=$3 WHERE organization_id=$1 AND scope_id=$2 AND phase=1 AND native_id=''`, org, scope, now.Add(2*time.Minute))
		return false, err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	var done bool
	err = db.QueryRow(ctx, `SELECT NOT EXISTS(SELECT FROM sync.github_repair WHERE organization_id=$1 AND scope_id=$2
 AND (NOT finished OR waiting_receipt IS NOT NULL))`, uuid.UUID(j.Org), uuid.UUID(j.Scope)).Scan(&done)
	return done, err
}

func (r *Repo) SaveRepair(ctx context.Context, j entity.GitHubRepair, ids []string) error {
	db := postgres.Conn(ctx, r.pool)
	org, scope := uuid.UUID(j.Org), uuid.UUID(j.Scope)
	// Always take the pacing lock before touching the leased row, as ClaimRepair does.
	_, err := db.Exec(ctx, `UPDATE sync.github_repair SET blocked_until=greatest(now()+interval '6 seconds',$3::timestamptz)
 WHERE organization_id=$1 AND scope_id=$2 AND phase=1 AND native_id=''`, org, scope, j.BlockedUntil)
	if err != nil {
		return err
	}
	var waiting *uuid.UUID
	if j.Waiting != nil {
		v := uuid.UUID(*j.Waiting)
		waiting = &v
	}
	tag, err := db.Exec(ctx, `UPDATE sync.github_repair SET claim=NULL, cursor_state=$6,ready_at=$7,retries=$8,
 last_error=$9,finished=$10,incomplete=incomplete OR $11,waiting_receipt=$12
 WHERE organization_id=$1 AND scope_id=$2 AND phase=$3 AND native_id=$4 AND claim=$5`,
		org, scope, j.Phase, j.NativeID, uuid.UUID(j.Claim), j.Cursor, j.Ready, j.Retry, j.Reason, j.Finished, j.Incomplete, waiting)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("github repair: expired claim")
	}
	if len(ids) > 0 {
		_, err = db.Exec(ctx, `INSERT INTO sync.github_repair(organization_id,scope_id,phase,native_id)
 SELECT $1,$2,$3,unnest($4::text[]) ON CONFLICT DO NOTHING`, org, scope, j.Phase+1, ids)
	}
	return err
}

func (r *Repo) AckRepair(ctx context.Context, org, receipt entity.ID) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `UPDATE sync.github_repair SET waiting_receipt=NULL,claim=NULL,ready_at=now(),last_error='',retries=0
 WHERE organization_id=$1 AND waiting_receipt=$2`, uuid.UUID(org), uuid.UUID(receipt))
	return err
}
