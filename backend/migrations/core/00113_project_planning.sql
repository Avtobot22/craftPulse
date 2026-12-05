-- +goose Up
CREATE TABLE view.project_planning (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    id uuid NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL,
    input_hash bytea NOT NULL CHECK (octet_length(input_hash) = 32),
    input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
    comparison jsonb NOT NULL CHECK (jsonb_typeof(comparison) = 'object'),
    owner_id uuid,
    deadline timestamptz,
    chosen_option text CHECK (chosen_option IN ('goal_first', 'unblock_first')),
    decided_at timestamptz,
    PRIMARY KEY (organization_id, project_id, id),
    FOREIGN KEY (organization_id, project_id) REFERENCES org.project (organization_id, id),
    FOREIGN KEY (organization_id, created_by) REFERENCES org.app_user (organization_id, id),
    FOREIGN KEY (organization_id, owner_id) REFERENCES org.app_user (organization_id, id),
    CHECK ((owner_id IS NULL) = (deadline IS NULL)),
    CHECK ((chosen_option IS NULL) = (decided_at IS NULL)),
    CHECK (chosen_option IS NULL OR owner_id IS NOT NULL)
);
CREATE INDEX project_planning_recent_idx ON view.project_planning (organization_id, project_id, created_at DESC, id);
ALTER TABLE view.project_planning ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON view.project_planning TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON view.project_planning FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON view.project_planning TO craftpulse_app;
GRANT SELECT ON view.project_planning TO craftpulse_backup;

-- +goose Down
DROP TABLE view.project_planning;
