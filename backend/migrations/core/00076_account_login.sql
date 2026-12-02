-- +goose Up
CREATE TABLE auth.account_identity (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    email text NOT NULL UNIQUE,
    password_hash bytea NOT NULL,
    github_id text UNIQUE
);
CREATE TABLE auth.account_membership (
    account_id uuid NOT NULL REFERENCES auth.account_identity,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    PRIMARY KEY (account_id, organization_id),
    UNIQUE (organization_id, user_id),
    FOREIGN KEY (organization_id,user_id) REFERENCES org.app_user (organization_id,id)
);
CREATE TABLE auth.account_grant (
    token_hash bytea PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES auth.account_identity,
    expires_at timestamptz NOT NULL
);
CREATE INDEX account_grant_expiry ON auth.account_grant (expires_at);
CREATE TABLE auth.account_login_limit (
    email_hash bytea PRIMARY KEY,
    started_at timestamptz NOT NULL,
    attempts integer NOT NULL
);
CREATE INDEX account_login_limit_expiry ON auth.account_login_limit(started_at);
CREATE TABLE auth.email_challenge (
    challenge_hash bytea PRIMARY KEY,
    code_hash bytea NOT NULL,
    email text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('register','reset','link')),
    session_id uuid,
    created_at timestamptz NOT NULL,
    attempts smallint NOT NULL DEFAULT 0,
    consumed boolean NOT NULL DEFAULT false,
    CHECK ((purpose='link')=(session_id IS NOT NULL))
);
CREATE INDEX email_challenge_quota ON auth.email_challenge(email,created_at);
CREATE INDEX email_challenge_expiry ON auth.email_challenge(created_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.account_identity, auth.account_membership, auth.account_grant, auth.account_login_limit, auth.email_challenge TO craftpulse_app;
GRANT SELECT ON auth.account_identity, auth.account_membership, auth.account_grant, auth.account_login_limit, auth.email_challenge TO craftpulse_backup;
-- +goose Down
DROP TABLE auth.account_login_limit, auth.email_challenge, auth.account_grant, auth.account_membership, auth.account_identity;
