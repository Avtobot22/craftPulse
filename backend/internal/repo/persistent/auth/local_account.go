package auth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgerrcode"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

func (r *Repo) ReserveLocalRoute(ctx context.Context, slug string, orgID entity.ID) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, "INSERT INTO auth.login_route (slug,organization_id) VALUES ($1,$2)", slug, uuid.UUID(orgID))
	return mapDuplicate(err)
}

func mapDuplicate(err error) error {
	if e, ok := errors.AsType[*pgconn.PgError](err); ok && e.Code == pgerrcode.UniqueViolation {
		return entity.ErrStateConflict
	}
	return err
}

func (r *Repo) AddLocalAccount(ctx context.Context, orgID entity.ID, name string, a entity.LocalAccount) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO auth.local_account
		(organization_id, username, user_id, password_hash, recovery_hash) VALUES ($1,$2,$3,$4,$5)`,
		uuid.UUID(orgID), name, uuid.UUID(a.UserID), a.PasswordHash, a.RecoveryHash)
	return mapDuplicate(err)
}

func (r *Repo) ReadLocalAccount(ctx context.Context, orgID entity.ID, name string) (entity.LocalAccount, error) {
	var a entity.LocalAccount
	var userID uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT user_id,password_hash,recovery_hash FROM auth.local_account
		WHERE organization_id=$1 AND username=$2 FOR UPDATE`, uuid.UUID(orgID), name).Scan(&userID, &a.PasswordHash, &a.RecoveryHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, entity.ErrInvalidAccountCredentials
	}
	a.UserID = entity.ID(userID)
	return a, err
}

func (r *Repo) LocalLoginEnabled(ctx context.Context, orgID entity.ID) (bool, error) {
	var enabled bool
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM auth.local_account WHERE organization_id=$1)`, uuid.UUID(orgID)).Scan(&enabled)
	return enabled, err
}

func (r *Repo) ReplaceLocalCredentials(ctx context.Context, orgID entity.ID, a entity.LocalAccount) error {
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `UPDATE auth.local_account SET password_hash=$3,recovery_hash=$4 WHERE organization_id=$1 AND user_id=$2`,
		uuid.UUID(orgID), uuid.UUID(a.UserID), a.PasswordHash, a.RecoveryHash)
	return err
}

func (r *Repo) PutInvitation(ctx context.Context, orgID entity.ID, invite entity.MemberInvitation) error {
	tag, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO auth.member_invitation
		(organization_id,username,role,invited_by,token_hash,expires_at)
		SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (SELECT 1 FROM auth.local_account WHERE organization_id=$1 AND username=$2)
		ON CONFLICT (organization_id,username) DO UPDATE SET role=EXCLUDED.role,invited_by=EXCLUDED.invited_by,
		token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at`,
		uuid.UUID(orgID), invite.Username, string(invite.Role), uuid.UUID(invite.InvitedBy), invite.TokenHash, invite.ExpiresAt)
	if err == nil && tag.RowsAffected() == 0 {
		return entity.ErrStateConflict
	}
	return err
}

func (r *Repo) ConsumeInvitation(ctx context.Context, orgID entity.ID, name string, tokenHash []byte, now time.Time) (entity.MemberInvitation, error) {
	var invite entity.MemberInvitation
	var by uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `DELETE FROM auth.member_invitation WHERE organization_id=$1 AND username=$2
		AND token_hash=$3 AND expires_at>$4 RETURNING role,invited_by`, uuid.UUID(orgID), name, tokenHash, now).Scan(&invite.Role, &by)
	if errors.Is(err, pgx.ErrNoRows) {
		return invite, entity.ErrInvalidAccountCredentials
	}
	invite.InvitedBy = entity.ID(by)
	return invite, err
}
