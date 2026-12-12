package cloud

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const (
	sourceReady  = ` NOT c.sync_paused AND (c.paused_until IS NULL OR c.paused_until<=now()) `
	sourceFields = `a.project_id,s.id,s.connection_id,s.area_id,e.actor_id,s.native_scope_id,i.provider,i.instance_key,s.display_name,cs.checked_at,e.requested_at,cs.heads`
	links        = ` JOIN change.check_execution e ON (e.organization_id,e.project_id)=(a.organization_id,a.project_id) AND e.mode='cloud'
 JOIN change.cloud_source cs ON (cs.organization_id,cs.project_id,cs.scope_id)=(a.organization_id,a.project_id,s.id) `
)

func (s *Source) fields() []any {
	return []any{(*uuid.UUID)(&s.Project), (*uuid.UUID)(&s.Scope), (*uuid.UUID)(&s.Connection), (*uuid.UUID)(&s.Area), (*uuid.UUID)(&s.Actor), &s.Native, &s.Provider, &s.Instance, &s.Name, &s.Since, &s.Requested, &s.Heads}
}

func (r *Repo) Tick(ctx context.Context, org entity.ID) error {
	return r.org(ctx, org, func(ctx context.Context, db postgres.DBTX) error {
		for _, sql := range []string{
			`INSERT INTO change.cloud_heartbeat VALUES ($1,now()) ON CONFLICT(organization_id) DO UPDATE SET seen_at=now()`,
			`INSERT INTO change.check_execution(organization_id,project_id,actor_id,mode)
 SELECT DISTINCT ON(a.project_id) a.organization_id,a.project_id,c.created_by,'cloud'` + sources + `WHERE ` + active + `
 AND NOT EXISTS(SELECT FROM change.profile_version v WHERE v.organization_id=$1 AND v.project_id=a.project_id)
 ORDER BY a.project_id,s.added_at,s.id ON CONFLICT DO NOTHING`,
			`INSERT INTO change.cloud_source(organization_id,project_id,scope_id)
 SELECT a.organization_id,a.project_id,s.id` + sources + ` JOIN change.check_execution e ON (e.organization_id,e.project_id)=(a.organization_id,a.project_id)
 WHERE ` + active + ` AND e.mode='cloud' ON CONFLICT DO NOTHING`,
			// The MR may predate onboarding or target a release branch. The
			// latest default branch is not a substitute for its exact base.
			`INSERT INTO change.cloud_run(organization_id,project_id,scope_id,sha,reason,event_key,ref_name)
 SELECT DISTINCT a.organization_id,a.project_id,s.id,b.sha,'base','base/'||b.sha||'/'||v.id::text,''
 ` + sources + links + `
 JOIN normalize.mr_version m ON (m.organization_id,m.area_id)=(a.organization_id,a.area_id)
 JOIN normalize.source_object obj ON (obj.organization_id,obj.id)=(m.organization_id,m.mr_id)
 CROSS JOIN LATERAL (SELECT coalesce(nullif(m.merge_base_sha,''),m.base_sha) AS sha) b
 JOIN LATERAL (SELECT id,confirmed_at FROM change.profile_version WHERE organization_id=$1 AND project_id=a.project_id ORDER BY version_no DESC LIMIT 1) v ON true
 WHERE ` + active + ` AND m.superseded_seq IS NULL AND m.state='open' AND obj.deleted_at IS NULL AND NOT obj.restricted
 AND b.sha ~ '^[0-9a-f]{40}$' AND b.sha<>m.head_sha
 AND EXISTS (SELECT FROM change.cloud_run h WHERE h.organization_id=$1 AND h.project_id=a.project_id AND h.scope_id=s.id AND h.sha=m.head_sha AND h.reason='request' AND h.status<>'cancelled')
 AND NOT EXISTS (SELECT FROM change.cloud_run done WHERE done.organization_id=$1 AND done.project_id=a.project_id AND done.scope_id=s.id AND done.sha=b.sha
 AND done.reason IN ('manual','default','push') AND done.created_at>=v.confirmed_at AND done.status IN ('queued','running','submitted','completed'))
 ON CONFLICT DO NOTHING`,
			`UPDATE change.cloud_run r SET status='cancelled' WHERE organization_id=$1 AND status IN ('queued','running')
 AND NOT EXISTS(SELECT 1` + sources + links + ` WHERE ` + active + ` AND a.project_id=r.project_id AND s.id=r.scope_id)`,
			`UPDATE change.cloud_run r SET status=CASE WHEN detail<>'' OR EXISTS(SELECT FROM ingest.receipt t WHERE t.organization_id=$1 AND t.id=ANY(r.receipts) AND t.status IN ('rejected','partial')) THEN 'partial' ELSE 'completed' END
 WHERE organization_id=$1 AND status='submitted' AND NOT EXISTS(SELECT FROM ingest.receipt t WHERE t.organization_id=$1 AND t.id=ANY(r.receipts) AND t.status='quarantined')`,
		} {
			if _, err := db.Exec(ctx, sql, uuid.UUID(org)); err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *Repo) Due(ctx context.Context, org entity.ID) (Source, error) {
	s := Source{Org: org}
	err := r.org(ctx, org, func(ctx context.Context, db postgres.DBTX) error {
		if err := db.QueryRow(ctx, `SELECT `+sourceFields+sources+links+`WHERE `+active+`
 AND `+sourceReady+` AND (cs.due_at<=now() OR (cs.last_error='' AND e.requested_at>coalesce(cs.checked_at,'-infinity') AND cs.due_at<now()+interval '3 minutes'))
 ORDER BY e.requested_at DESC NULLS LAST,cs.due_at LIMIT 1 FOR UPDATE OF cs SKIP LOCKED`, uuid.UUID(org)).Scan(s.fields()...); err != nil {
			return err
		}
		_, err := db.Exec(ctx, `UPDATE change.cloud_source SET due_at=now()+interval '5 minutes' WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3`, uuid.UUID(org), uuid.UUID(s.Project), uuid.UUID(s.Scope))
		return err
	})
	return s, err
}

func (r *Repo) Schedule(ctx context.Context, s Source, at time.Time, revs []entity.CloudRevision, problem string) error {
	return r.org(ctx, s.Org, func(ctx context.Context, db postgres.DBTX) error {
		org, project, scope := uuid.UUID(s.Org), uuid.UUID(s.Project), uuid.UUID(s.Scope)
		heads := []string{}
		for _, v := range revs {
			if v.Ref != "" && v.Kind != "request" {
				heads = append(heads, v.SHA)
			}
		}
		_, err := db.Exec(ctx, `UPDATE change.cloud_source SET due_at=now()+interval '2 minutes',last_error=$4,
 heads=CASE WHEN $4='' THEN $6 ELSE heads END,
 checked_at=CASE WHEN $4='' THEN $5 ELSE checked_at END WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3`, org, project, scope, problem, at, heads)
		if err != nil {
			return err
		}
		var mode string
		if err = db.QueryRow(ctx, `SELECT mode FROM change.check_execution WHERE organization_id=$1 AND project_id=$2 FOR UPDATE`, org, project).Scan(&mode); err != nil || mode != "cloud" {
			return err
		}
		mainSHA := ""
		for _, v := range revs {
			if v.Kind == "default" {
				mainSHA = v.SHA
			}
		}
		seen := map[string]bool{}
		for _, v := range revs {
			reason, key := v.Kind, "commit/"+v.SHA
			if reason == "default" {
				key = "default/" + v.SHA
				if (s.Requested == nil || s.Since != nil && !s.Requested.After(*s.Since)) && slices.Contains(s.Heads, v.SHA) {
					var done bool
					if err := db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM change.cloud_run WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3 AND sha=$4 AND reason IN ('default','manual') AND status<>'cancelled')`, org, project, scope, v.SHA).Scan(&done); err != nil {
						return err
					}
					if done {
						continue
					}
				}
			}
			if v.Kind == "push" && (v.SHA == mainSHA || slices.Contains(s.Heads, v.SHA)) {
				continue
			}
			if reason == "request" {
				v.Ref = "request/" + v.Ref
				key = "request/" + v.Ref + "/" + v.SHA
			}
			if reason == "default" && s.Requested != nil && (s.Since == nil || s.Requested.After(*s.Since)) {
				reason, key = "manual", "manual/"+s.Requested.UTC().Format(time.RFC3339Nano)
			}
			if s.Since == nil && v.Kind == "push" {
				// Seed existing branch heads so connecting a repository does not enqueue its history.
				reason = "seed"
			}
			if seen[key] {
				continue
			}
			seen[key] = true
			_, err = db.Exec(ctx, `INSERT INTO change.cloud_run(organization_id,project_id,scope_id,sha,reason,event_key,status,ref_name)
 VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $5='seed' THEN 'cancelled' ELSE 'queued' END,$7)
 ON CONFLICT DO NOTHING`, org, project, scope, v.SHA, reason, key, v.Ref)
			if err != nil {
				return err
			}
		}
		_, err = db.Exec(ctx, `UPDATE change.check_execution target SET requested_at=NULL WHERE organization_id=$1 AND project_id=$2
 AND requested_at<=$3 AND NOT EXISTS(SELECT 1`+sources+links+` WHERE `+active+` AND a.project_id=$2 AND coalesce(cs.checked_at,'-infinity')<target.requested_at AND (cs.last_error='' OR NOT (`+sourceReady+`)))`, org, project, at)
		return err
	})
}

func (r *Repo) Claim(ctx context.Context, org entity.ID) (Job, error) {
	j := Job{Source: Source{Org: org}}
	err := r.org(ctx, org, func(ctx context.Context, db postgres.DBTX) error {
		row := db.QueryRow(ctx, `SELECT `+sourceFields+`,r.id,r.sha,r.reason,r.ref_name,r.attempt`+sources+links+`
 JOIN change.cloud_run r ON (r.organization_id,r.project_id,r.scope_id)=(a.organization_id,a.project_id,s.id)
 WHERE `+active+` AND `+sourceReady+` AND ((r.status='queued' AND (r.lease_until IS NULL OR r.lease_until<=now())) OR (r.status='running' AND r.lease_until<now()))
 AND NOT EXISTS(SELECT FROM change.cloud_run other WHERE other.organization_id=$1 AND other.project_id=r.project_id AND other.status='running' AND other.lease_until>=now())
 ORDER BY r.reason='manual' DESC, r.created_at,r.reason='default' DESC,r.id LIMIT 1 FOR UPDATE OF e,r SKIP LOCKED`, uuid.UUID(org))
		if err := row.Scan(append(j.fields(), (*uuid.UUID)(&j.ID), &j.SHA, &j.Reason, &j.Ref, &j.Attempt)...); err != nil {
			return err
		}
		j.Attempt++
		_, err := db.Exec(ctx, `UPDATE change.cloud_run SET status='running',attempt=attempt+1,lease_until=now()+interval '50 minutes' WHERE organization_id=$1 AND id=$2`, uuid.UUID(org), uuid.UUID(j.ID))
		return err
	})
	return j, err
}

// DeferPoll releases the poll lease without consuming a manual request or
// advancing the cursor. The connection pause applies to all of its scopes.
func (r *Repo) DeferPoll(ctx context.Context, s Source, until time.Time) error {
	return r.org(ctx, s.Org, func(ctx context.Context, db postgres.DBTX) error {
		_, err := db.Exec(ctx, `UPDATE change.cloud_source SET due_at=$4,last_error='' WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3`, uuid.UUID(s.Org), uuid.UUID(s.Project), uuid.UUID(s.Scope), until)
		return err
	})
}

// DeferScan preserves the original event and frees the project for other
// repositories. A cancelled or reclaimed lease cannot requeue the job.
func (r *Repo) DeferScan(ctx context.Context, j Job, until time.Time) error {
	return r.org(ctx, j.Org, func(ctx context.Context, db postgres.DBTX) error {
		_, err := db.Exec(ctx, `UPDATE change.cloud_run SET status='queued',lease_until=$4
 WHERE organization_id=$1 AND id=$2 AND attempt=$3 AND status='running'`, uuid.UUID(j.Org), uuid.UUID(j.ID), j.Attempt, until)
		return err
	})
}

func (r *Repo) Current(ctx context.Context, j Job) error {
	var ok bool
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT true`+sources+links+` JOIN change.cloud_run r ON (r.organization_id,r.project_id,r.scope_id)=(a.organization_id,a.project_id,s.id)
 WHERE `+active+` AND r.id=$2 AND r.status='running' AND r.attempt=$3 FOR SHARE OF e,a,s,c,r`, uuid.UUID(j.Org), uuid.UUID(j.ID), j.Attempt).Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return entity.ErrNotFound
	}
	return err
}

func (r *Repo) Finish(ctx context.Context, j Job, profiles []string, receipts []uuid.UUID, detail string) error {
	return r.org(ctx, j.Org, func(ctx context.Context, db postgres.DBTX) error {
		// Reuse produces no normalized receipt. Advance the same knowledge
		// clock as ingest so an in-flight summary cannot miss this revision.
		var seq *int64
		if len(j.Reused) > 0 {
			n, err := r.clock.NextSeq(ctx, j.Org)
			if err != nil {
				return err
			}
			seq = &n
		}
		tag, err := db.Exec(ctx, `UPDATE change.cloud_run SET reuse_seq=$9,scanned=coalesce($7,'{}'::jsonb),reused=coalesce($8,'{}'::jsonb),finished_at=now(),profiles=coalesce($4::text[],'{}'),receipts=coalesce($5::uuid[],'{}'),detail=$6,
 status=CASE WHEN cardinality($5::uuid[])>0 THEN 'submitted' WHEN coalesce($8,'{}'::jsonb)<>'{}'::jsonb AND $6='' THEN 'completed' ELSE 'failed' END,lease_until=NULL
 WHERE organization_id=$1 AND id=$2 AND attempt=$3 AND status='running'`, uuid.UUID(j.Org), uuid.UUID(j.ID), j.Attempt, profiles, receipts, detail, j.Scanned, j.Reused, seq)
		if err == nil && tag.RowsAffected() == 1 && len(j.Reused) > 0 && j.Refresh != nil {
			return refreshReviews(ctx, db, j)
		}
		return err
	})
}
