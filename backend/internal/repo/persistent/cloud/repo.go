// Package cloud persists project settings, polling cursors and durable scan jobs.
package cloud

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

type Transactor interface {
	InOrgTx(context.Context, entity.ID, func(context.Context) error) error
}

type KnowledgeClock interface {
	NextSeq(context.Context, entity.ID) (int64, error)
}

type Repo struct {
	clock KnowledgeClock
	pool  *pgxpool.Pool
	tx    Transactor
}

func New(pool *pgxpool.Pool, tx Transactor, clock KnowledgeClock) *Repo {
	return &Repo{pool: pool, tx: tx, clock: clock}
}

const sources = ` FROM org.project_area a
 JOIN org.project p ON (p.organization_id,p.id)=(a.organization_id,a.project_id) AND p.status='active'
 JOIN connect.connection_scope s ON (s.organization_id,s.area_id)=(a.organization_id,a.area_id) AND s.status='active' AND s.scope_kind='repository'
 JOIN connect.connection c ON (c.organization_id,c.id)=(s.organization_id,s.connection_id) AND c.status='active' AND c.adapter_kind='builtin'
 JOIN connect.source_instance i ON (i.organization_id,i.id)=(c.organization_id,c.instance_id) AND i.provider IN ('github','gitlab') `
const active = ` a.organization_id=$1 AND a.superseded_seq IS NULL AND a.valid @> now() `

func (r *Repo) Execution(ctx context.Context, s entity.Subject, project entity.ID, action string) (entity.CheckExecution, error) {
	var out entity.CheckExecution
	var legacy bool
	org, p := uuid.UUID(s.OrganizationID), uuid.UUID(project)
	err := r.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		db := postgres.Conn(ctx, r.pool)
		out = entity.CheckExecution{Runs: []entity.CloudCheckRun{}, Discovered: []string{}}
		err := db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM change.cloud_heartbeat WHERE organization_id=$1 AND seen_at>now()-interval '2 minutes'),
 (SELECT count(*)`+sources+`WHERE `+active+`AND a.project_id=$2),
 EXISTS(SELECT FROM change.profile_version WHERE organization_id=$1 AND project_id=$2)`, org, p).Scan(&out.Available, &out.Repositories, &legacy)
		if err != nil {
			return err
		}

		if action != "" {
			if _, err = db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,119))`, p); err != nil {
				return err
			}
		}
		err = db.QueryRow(ctx, `SELECT mode,discovered,requested_at IS NOT NULL FROM change.check_execution WHERE organization_id=$1 AND project_id=$2`, org, p).Scan(&out.Mode, &out.Discovered, &out.Pending)
		if errors.Is(err, pgx.ErrNoRows) {
			out.Mode = "ci"
			if !legacy && out.Available && out.Repositories > 0 {
				out.Mode = "cloud"
			}
		} else if err != nil {
			return err
		}
		if action != "" {
			switch action {
			case "cloud", "ci":
				out.Mode = action
			case "run":
				if out.Mode != "cloud" {
					return entity.ErrVersionConflict
				}
			case "review":
				out.Discovered = []string{}
			default:
				return &entity.ValidationError{Fields: []entity.FieldError{{Field: "/action", Code: entity.FieldNotAllowedValue}}}
			}
			if out.Mode == "cloud" && action != "review" && (!out.Available || out.Repositories == 0) {
				return entity.ErrVersionConflict
			}
			out.Pending = out.Mode == "cloud" && (action != "review" || out.Pending)
			_, err = db.Exec(ctx, `INSERT INTO change.check_execution(organization_id,project_id,mode,actor_id,requested_at)
 VALUES($1,$2,$3,$4,CASE WHEN $5 THEN now() END)
 ON CONFLICT(organization_id,project_id) DO UPDATE SET mode=excluded.mode,
 actor_id=CASE WHEN $6='review' THEN check_execution.actor_id ELSE excluded.actor_id END,
 requested_at=CASE WHEN $6='review' THEN check_execution.requested_at ELSE excluded.requested_at END,
 discovered=CASE WHEN $6='review' THEN '{}' ELSE check_execution.discovered END`, org, p, out.Mode, uuid.UUID(s.UserID), out.Pending, action)
			if err != nil {
				return err
			}
			// A new request may retry a failed poll immediately. Keep the error
			// gate in Due so a failing scope cannot spin while another waits.
			if out.Pending && action != "review" {
				_, err = db.Exec(ctx, `UPDATE change.cloud_source SET last_error='' WHERE organization_id=$1 AND project_id=$2 AND last_error<>''`, org, p)
				if err != nil {
					return err
				}
			}
			if action == "ci" {
				_, err = db.Exec(ctx, `UPDATE change.cloud_run SET status='cancelled' WHERE organization_id=$1 AND project_id=$2 AND status IN ('queued','running')`, org, p)
				if err != nil {
					return err
				}
			}
		}
		rows, err := db.Query(ctx, `WITH repositories AS (
 SELECT s.id,coalesce(nullif(v.path,''),s.display_name) AS repository,i.provider,c.paused_until,c.sync_paused,`+sourceReady+` AS ready
 `+sources+`
 LEFT JOIN normalize.source_object o ON (o.organization_id,o.id)=(s.organization_id,s.area_id) AND NOT o.restricted AND o.deleted_at IS NULL
 LEFT JOIN normalize.repository_version v ON (v.organization_id,v.repository_id)=(o.organization_id,o.id) AND v.superseded_seq IS NULL
 WHERE `+active+` AND a.project_id=$2
 ), history AS (
 SELECT s.repository,r.sha,r.reason,r.status,r.detail,r.created_at,r.profiles,
 (SELECT count(*) FROM jsonb_object_keys(r.scanned)),(SELECT count(*) FROM jsonb_object_keys(r.reused))
 FROM repositories s JOIN change.cloud_run r ON r.organization_id=$1 AND r.project_id=$2 AND r.scope_id=s.id
 WHERE r.reason<>'seed'
 UNION ALL SELECT s.repository,'','poll','failed',cs.last_error,cs.due_at-interval '2 minutes','{}'::text[],0,0
 FROM repositories s JOIN change.cloud_source cs ON cs.organization_id=$1 AND cs.project_id=$2 AND cs.scope_id=s.id
 WHERE $3='cloud' AND cs.last_error<>'' AND s.ready
 )
 SELECT repository,'','poll','queued',
 CASE WHEN sync_paused THEN 'Сбор приостановлен администратором. Проверки продолжатся после возобновления сбора.'
 ELSE (CASE provider WHEN 'github' THEN 'GitHub' ELSE 'GitLab' END) ||
 ' ограничил частоту запросов до ' || to_char(paused_until AT TIME ZONE 'UTC','DD.MM.YYYY HH24:MI:SS') || ' UTC. Повторим автоматически.' END,
 greatest(paused_until,now()),'{}'::text[],0,0
 FROM repositories WHERE $3='cloud' AND NOT ready
 UNION ALL (SELECT * FROM history ORDER BY status='running' DESC,created_at DESC,reason='manual' DESC,sha LIMIT 20)`, org, p, out.Mode)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var v entity.CloudCheckRun
			if err := rows.Scan(&v.Repository, &v.SHA, &v.Reason, &v.Status, &v.Detail, &v.CreatedAt, &v.Profiles, &v.Scanned, &v.Reused); err != nil {
				return err
			}
			out.Runs = append(out.Runs, v)
		}
		return rows.Err()
	})
	return out, err
}

type Source struct {
	Org, Project, Scope, Connection, Area, Actor entity.ID
	Native, Provider, Instance, Name             string
	Heads                                        []string
	Since, Requested                             *time.Time
}

type Job struct {
	Scanned, Reused map[string]string
	Refresh         func(context.Context, entity.ID) error
	Source
	ID               entity.ID
	SHA, Reason, Ref string
	Attempt          int
}

func (r *Repo) org(ctx context.Context, org entity.ID, fn func(context.Context, postgres.DBTX) error) error {
	return r.tx.InOrgTx(ctx, org, func(ctx context.Context) error { return fn(ctx, postgres.Conn(ctx, r.pool)) })
}
