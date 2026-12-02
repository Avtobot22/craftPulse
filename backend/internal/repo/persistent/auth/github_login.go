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

func (r *Repo) SaveGitHubAttempt(ctx context.Context, a entity.GitHubAttempt) error {
	var session *uuid.UUID
	if !a.SessionID.IsZero() {
		s := uuid.UUID(a.SessionID)
		session = &s
	}
	_, err := postgres.Conn(ctx, r.pool).Exec(ctx, `INSERT INTO auth.github_login_attempt
 (cookie_hash,state_hash,verifier,intent,session_id,expires_at,organization_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, a.CookieHash, a.StateHash, a.Verifier, a.Intent, session, a.ExpiresAt, uuid.UUID(a.OrganizationID))
	return err
}

func (r *Repo) TakeGitHubAttempt(ctx context.Context, cookie, state []byte, now time.Time) (entity.GitHubAttempt, bool, error) {
	var a entity.GitHubAttempt
	var org uuid.UUID
	var session *uuid.UUID
	err := postgres.Conn(ctx, r.pool).QueryRow(ctx, `DELETE FROM auth.github_login_attempt a USING auth.login_route r
 WHERE a.cookie_hash=$1 AND a.state_hash=$2 AND a.expires_at>$3 AND r.organization_id=a.organization_id RETURNING a.verifier,a.intent,a.session_id,a.organization_id,r.slug`, cookie, state, now).Scan(&a.Verifier, &a.Intent, &session, &org, &a.OrganizationSlug)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, false, nil
	}
	a.OrganizationID = entity.ID(org)
	if session != nil {
		a.SessionID = entity.ID(*session)
	}
	return a, err == nil, err
}
