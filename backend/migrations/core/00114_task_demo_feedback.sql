-- +goose Up
CREATE TABLE org.task_demo_feedback (
    organization_id uuid NOT NULL,
    id uuid NOT NULL,
    project_id uuid NOT NULL,
    task_id uuid NOT NULL,
    service_id uuid NOT NULL,
    environment text NOT NULL CHECK (environment ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$'),
    revision text NOT NULL CHECK (revision ~ '^([a-f0-9]{40}|[a-f0-9]{64})$'),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    author_id uuid NOT NULL,
    created_at timestamptz NOT NULL,
    idempotency_key uuid NOT NULL,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, author_id, idempotency_key),
    FOREIGN KEY (organization_id, project_id) REFERENCES org.project (organization_id, id),
    FOREIGN KEY (organization_id, task_id) REFERENCES normalize.source_object (organization_id, id),
    FOREIGN KEY (organization_id, service_id) REFERENCES org.service (organization_id, id),
    FOREIGN KEY (organization_id, author_id) REFERENCES org.app_user (organization_id, id)
);
CREATE INDEX task_demo_feedback_version_idx ON org.task_demo_feedback
    (organization_id, project_id, task_id, service_id, environment, revision, created_at DESC, id DESC);
ALTER TABLE org.task_demo_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON org.task_demo_feedback TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON org.task_demo_feedback FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT ON org.task_demo_feedback TO craftpulse_app;
GRANT SELECT ON org.task_demo_feedback TO craftpulse_backup;

-- +goose Down
DROP TABLE org.task_demo_feedback;
