-- +goose Up
-- TEMP github-repair: after synchronization remove the worker and drop this table
-- in a NEW migration. Keep this migration in deployed databases' history.
CREATE TABLE sync.github_repair (
    organization_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    phase smallint NOT NULL CHECK (phase BETWEEN 1 AND 4),
    native_id text NOT NULL,
    cursor_state jsonb NOT NULL DEFAULT '{}',
    ready_at timestamptz NOT NULL DEFAULT now(),
    blocked_until timestamptz,
    claim uuid,
    retries integer NOT NULL DEFAULT 0,
    last_error text NOT NULL DEFAULT '',
    waiting_receipt uuid,
    finished boolean NOT NULL DEFAULT false,
    incomplete boolean NOT NULL DEFAULT false,
    PRIMARY KEY (organization_id, scope_id, phase, native_id),
    FOREIGN KEY (organization_id, scope_id) REFERENCES connect.connection_scope (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX github_repair_pending ON sync.github_repair (organization_id, scope_id, phase, ready_at)
    WHERE NOT finished OR waiting_receipt IS NOT NULL;
CREATE INDEX github_repair_receipt ON sync.github_repair (organization_id, waiting_receipt) WHERE waiting_receipt IS NOT NULL;
ALTER TABLE sync.github_repair ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON sync.github_repair TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON sync.github_repair FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE ON sync.github_repair TO craftpulse_app;
GRANT SELECT ON sync.github_repair TO craftpulse_backup;

-- +goose Down
DROP TABLE sync.github_repair;
