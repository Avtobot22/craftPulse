package auth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) SaveChallenge(ctx context.Context, c entity.AccountChallenge) error {
	db := postgres.Conn(ctx, r.pool)
	// Serialize the short quota check and insert before delivery happens outside the transaction.
	if _, err := db.Exec(ctx, "SELECT pg_advisory_xact_lock(370615732317)"); err != nil {
		return err
	}
	var limited bool
	err := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM auth.email_challenge WHERE email=$1 AND created_at>$2::timestamptz-interval '60 seconds') OR
 (SELECT count(*) FROM auth.email_challenge WHERE email=$1 AND created_at>$2::timestamptz-interval '1 hour')>=8 OR
 (SELECT count(*) FROM auth.email_challenge WHERE created_at>$2::timestamptz-interval '1 hour')>=1000`, c.Email, c.CreatedAt).Scan(&limited)
	if err != nil {
		return err
	}
	if limited {
		return entity.ErrAccountRateLimit
	}
	// Resending replaces a previous code for the same flow and browser session.
	if _, err := db.Exec(ctx, `UPDATE auth.email_challenge SET consumed=true WHERE email=$1 AND purpose=$2 AND session_id IS NOT DISTINCT FROM nullif($3,'00000000-0000-0000-0000-000000000000')::uuid AND NOT consumed`, c.Email, c.Purpose, c.SessionID.String()); err != nil {
		return err
	}
	var session any
	if !c.SessionID.IsZero() {
		session = uuid.UUID(c.SessionID)
	}
	_, err = db.Exec(ctx, `INSERT INTO auth.email_challenge(challenge_hash,code_hash,email,purpose,session_id,created_at) VALUES($1,$2,$3,$4,$5,$6)`, c.ChallengeHash, c.CodeHash, c.Email, c.Purpose, session, c.CreatedAt)
	return err
}

func (r *Repo) AttemptChallenge(ctx context.Context, hash []byte, now time.Time) (entity.AccountChallenge, error) {
	var c entity.AccountChallenge
	var session uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `UPDATE auth.email_challenge SET attempts=attempts+1 WHERE challenge_hash=$1 AND NOT consumed AND attempts<5 AND created_at>$2::timestamptz-interval '10 minutes' RETURNING code_hash,email,purpose,coalesce(session_id,'00000000-0000-0000-0000-000000000000'),created_at`, hash, now).Scan(&c.CodeHash, &c.Email, &c.Purpose, &session, &c.CreatedAt)
	c.SessionID = entity.ID(session)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, entity.ErrInvalidAccountCredentials
	}
	return c, err
}

func (r *Repo) FinishChallenge(ctx context.Context, hash []byte) error {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, "UPDATE auth.email_challenge SET consumed=true WHERE challenge_hash=$1 AND NOT consumed", hash)
	if err == nil && tag.RowsAffected() != 1 {
		return entity.ErrInvalidAccountCredentials
	}
	return err
}

func (r *Repo) LockIdentity(ctx context.Context, email, github string, member entity.Subject) (entity.AccountIdentity, error) {
	// The two supplied selectors must converge on one identity; a conflict requires explicit recovery.
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT id,coalesce(email,''),coalesce(github_id,''),password_hash FROM auth.account_identity a WHERE email=nullif($1,'') OR github_id=nullif($2,'') OR EXISTS (SELECT 1 FROM auth.account_membership m WHERE m.account_id=a.id AND m.organization_id=$3 AND m.user_id=$4) ORDER BY id FOR UPDATE`, email, github, uuid.UUID(member.OrganizationID), uuid.UUID(member.UserID))
	if err != nil {
		return entity.AccountIdentity{}, err
	}
	defer rows.Close()
	var a entity.AccountIdentity
	for rows.Next() {
		if !a.ID.IsZero() {
			return a, entity.ErrStateConflict
		}
		var id uuid.UUID
		if err := rows.Scan(&id, &a.Email, &a.GitHub, &a.PasswordHash); err != nil {
			return a, err
		}
		a.ID = entity.ID(id)
	}
	return a, rows.Err()
}

func (r *Repo) SaveIdentity(ctx context.Context, a *entity.AccountIdentity) error {
	db := postgres.Conn(ctx, r.pool)
	var id uuid.UUID
	if a.ID.IsZero() {
		err := db.QueryRow(ctx, "INSERT INTO auth.account_identity(email,github_id,password_hash) VALUES(nullif($1,''),nullif($2,''),$3) RETURNING id", a.Email, a.GitHub, a.PasswordHash).Scan(&id)
		a.ID = entity.ID(id)
		return mapDuplicate(err)
	}
	_, err := db.Exec(ctx, "UPDATE auth.account_identity SET email=nullif($2,''),github_id=nullif($3,''),password_hash=$4 WHERE id=$1", uuid.UUID(a.ID), a.Email, a.GitHub, a.PasswordHash)
	return mapDuplicate(err)
}

func (r *Repo) BindMember(ctx context.Context, id, org, user entity.ID) error {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO auth.account_membership(account_id,organization_id,user_id) VALUES($1,$2,$3) ON CONFLICT(account_id,organization_id) DO UPDATE SET user_id=excluded.user_id WHERE auth.account_membership.user_id=excluded.user_id`, uuid.UUID(id), uuid.UUID(org), uuid.UUID(user))
	if err == nil && tag.RowsAffected() != 1 {
		return entity.ErrStateConflict
	}
	return mapDuplicate(err)
}

func (r *Repo) ActiveMemberSession(ctx context.Context, s entity.Subject, now time.Time) error {
	var ok bool
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT true FROM auth.session s JOIN org.app_user u ON (u.organization_id,u.id)=(s.organization_id,s.user_id) JOIN org.organization o ON o.organization_id=u.organization_id WHERE s.organization_id=$1 AND s.user_id=$2 AND s.id=$3 AND s.ended_at IS NULL AND s.expires_at>$4 AND s.last_activity_at>$5 AND u.status='active' AND o.status='active' FOR UPDATE OF s,u,o`, uuid.UUID(s.OrganizationID), uuid.UUID(s.UserID), uuid.UUID(s.SessionID), now, now.Add(-entity.SessionIdleTimeout)).Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return entity.ErrAuthRequired
	}
	return err
}

func (r *Repo) SaveGrant(ctx context.Context, id entity.ID, hash []byte, expires time.Time) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, "INSERT INTO auth.account_grant(token_hash,account_id,expires_at) VALUES($1,$2,$3)", hash, uuid.UUID(id), expires)
	return err
}

func (r *Repo) ReadGrant(ctx context.Context, hash []byte, now time.Time) (entity.AccountIdentity, error) {
	var a entity.AccountIdentity
	var id uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT a.id,coalesce(a.email,'') FROM auth.account_grant g JOIN auth.account_identity a ON a.id=g.account_id WHERE g.token_hash=$1 AND g.expires_at>$2 FOR UPDATE OF a,g`, hash, now).Scan(&id, &a.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		err = entity.ErrInvalidAccountCredentials
	}
	a.ID = entity.ID(id)
	return a, err
}

func (r *Repo) ConsumeGrant(ctx context.Context, hash []byte) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, "DELETE FROM auth.account_grant WHERE token_hash=$1", hash)
	return err
}

func (r *Repo) RevokeAccountSessions(ctx context.Context, id entity.ID, now time.Time) error {
	db := postgres.Conn(ctx, r.pool)
	if _, err := db.Exec(ctx, "DELETE FROM auth.account_grant WHERE account_id=$1", uuid.UUID(id)); err != nil {
		return err
	}
	_, err := db.Exec(ctx, `UPDATE auth.session s SET ended_at=$2,end_reason='replaced' FROM auth.account_membership m WHERE m.account_id=$1 AND (s.organization_id,s.user_id)=(m.organization_id,m.user_id) AND s.ended_at IS NULL`, uuid.UUID(id), now)
	return err
}

func (r *Repo) MemberOrgs(ctx context.Context, id entity.ID) ([]entity.ID, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, `SELECT organization_id FROM auth.account_membership WHERE account_id=$1 ORDER BY organization_id`, uuid.UUID(id))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []entity.ID{}
	for rows.Next() {
		var org uuid.UUID
		if err := rows.Scan(&org); err != nil {
			return nil, err
		}
		ids = append(ids, entity.ID(org))
	}
	return ids, rows.Err()
}

func (r *Repo) MemberOrg(ctx context.Context, id, org entity.ID) (entity.AccountOrganization, entity.ID, error) {
	var o entity.AccountOrganization
	var user uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT r.slug,o.name,u.id FROM auth.account_membership m JOIN auth.login_route r USING(organization_id) JOIN org.organization o USING(organization_id) JOIN org.app_user u ON (u.organization_id,u.id)=(m.organization_id,m.user_id) WHERE m.account_id=$1 AND m.organization_id=$2 AND u.status='active' AND o.status='active' FOR SHARE OF o,u`, uuid.UUID(id), uuid.UUID(org)).Scan(&o.Slug, &o.Name, &user)
	if errors.Is(err, pgx.ErrNoRows) {
		err = entity.ErrForbidden
	}
	return o, entity.ID(user), err
}

// ChargeLogin serializes guesses per normalized mailbox across all app replicas.
func (r *Repo) ChargeLogin(ctx context.Context, emailHash []byte, now time.Time) error {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO auth.account_login_limit(email_hash,started_at,attempts) VALUES($1,$2,1)
 ON CONFLICT(email_hash) DO UPDATE SET
 started_at=CASE WHEN account_login_limit.started_at<=$2::timestamptz-interval '10 minutes' THEN $2 ELSE account_login_limit.started_at END,
 attempts=CASE WHEN account_login_limit.started_at<=$2::timestamptz-interval '10 minutes' THEN 1 ELSE account_login_limit.attempts+1 END
 WHERE account_login_limit.attempts<15 OR account_login_limit.started_at<=$2::timestamptz-interval '10 minutes'`, emailHash, now)
	if err == nil && tag.RowsAffected() == 0 {
		return entity.ErrAccountRateLimit
	}
	return err
}

func (r *Repo) ClearLoginLimit(ctx context.Context, emailHash []byte) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, "DELETE FROM auth.account_login_limit WHERE email_hash=$1", emailHash)
	return err
}
