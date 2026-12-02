-- +goose Up
-- Browser login precedes the choice of an organization. Only the single-use browser and state hashes resolve an attempt.
CREATE TABLE auth.github_login_attempt (
    cookie_hash bytea PRIMARY KEY CHECK (octet_length(cookie_hash) = 32),
    state_hash bytea NOT NULL CHECK (octet_length(state_hash) = 32),
    verifier text NOT NULL,
    intent text NOT NULL CHECK (intent IN ('login', 'link')),
    session_id uuid,
    expires_at timestamptz NOT NULL,
    CHECK ((intent = 'link') = (session_id IS NOT NULL))
);
CREATE INDEX github_login_attempt_expires_idx ON auth.github_login_attempt (expires_at);
GRANT SELECT, INSERT, DELETE ON auth.github_login_attempt TO craftpulse_app;
GRANT SELECT ON auth.github_login_attempt TO craftpulse_backup;

-- +goose Down
DROP TABLE auth.github_login_attempt;
