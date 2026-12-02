-- +goose Up
CREATE TABLE auth.local_account (
    organization_id uuid NOT NULL,
    username text COLLATE "C" NOT NULL,
    user_id uuid NOT NULL,
    password_hash bytea NOT NULL,
    recovery_hash bytea NOT NULL,
    PRIMARY KEY (organization_id, username),
    UNIQUE (organization_id, user_id),
    FOREIGN KEY (organization_id, user_id) REFERENCES org.app_user (organization_id, id)
);
CREATE TABLE auth.member_invitation (
    organization_id uuid NOT NULL,
    username text COLLATE "C" NOT NULL,
    token_hash bytea NOT NULL,
    role text NOT NULL CHECK (role IN ('developer','tech_lead','project_manager')),
    invited_by uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (organization_id, username),
    FOREIGN KEY (organization_id, invited_by) REFERENCES org.app_user (organization_id, id)
);
ALTER TABLE auth.local_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.member_invitation ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON auth.local_account TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY org_isolation ON auth.member_invitation TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON auth.local_account FOR SELECT TO craftpulse_backup USING (true);
CREATE POLICY backup_read ON auth.member_invitation FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.local_account, auth.member_invitation TO craftpulse_app;
GRANT SELECT ON auth.local_account, auth.member_invitation TO craftpulse_backup;

-- +goose Down
DROP TABLE auth.member_invitation, auth.local_account;
