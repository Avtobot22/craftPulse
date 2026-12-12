-- +goose Up
CREATE TABLE change.check_execution (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    mode text NOT NULL CHECK (mode IN ('cloud','ci')),
    actor_id uuid NOT NULL,
    requested_at timestamptz,
    discovered text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (organization_id,project_id),
    FOREIGN KEY (organization_id,project_id) REFERENCES org.project (organization_id,id)
);
CREATE TABLE change.cloud_source (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    checked_at timestamptz,
    heads text[] NOT NULL DEFAULT '{}',
    observed text[] NOT NULL DEFAULT '{}',
    due_at timestamptz NOT NULL DEFAULT now(),
    last_error text NOT NULL DEFAULT '',
    PRIMARY KEY (organization_id,project_id,scope_id),
    FOREIGN KEY (organization_id,project_id) REFERENCES change.check_execution ON DELETE CASCADE
);
CREATE TABLE change.cloud_run (
    organization_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT uuidv7(),
    project_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    sha text NOT NULL CHECK (sha ~ '^[0-9a-f]{40}$'),
    ref_name text NOT NULL DEFAULT '',
    reason text NOT NULL,
    event_key text NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','submitted','completed','partial','failed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    attempt int NOT NULL DEFAULT 0,
    detail text NOT NULL DEFAULT '',
    profiles text[] NOT NULL DEFAULT '{}',
    receipts uuid[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (organization_id,id),
    FOREIGN KEY (organization_id,project_id,scope_id) REFERENCES change.cloud_source ON DELETE CASCADE,
    UNIQUE (organization_id,project_id,scope_id,event_key)
);
CREATE INDEX cloud_run_revision ON change.cloud_run (organization_id,project_id,scope_id,sha);
CREATE INDEX cloud_run_queue ON change.cloud_run (organization_id,status,created_at);
CREATE INDEX cloud_run_history ON change.cloud_run (organization_id,project_id,created_at DESC);
CREATE TABLE change.cloud_output (
    organization_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    ref_name text NOT NULL,
    PRIMARY KEY (organization_id,receipt_id),
    FOREIGN KEY (organization_id,receipt_id) REFERENCES ingest.receipt ON DELETE CASCADE
);
CREATE TABLE change.cloud_heartbeat (
    organization_id uuid PRIMARY KEY,
    seen_at timestamptz NOT NULL
);
-- +goose StatementBegin
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['check_execution','cloud_source','cloud_run','cloud_output','cloud_heartbeat'] LOOP
        EXECUTE format('ALTER TABLE change.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY org_isolation ON change.%I TO craftpulse_app USING (organization_id = NULLIF(current_setting(''craftpulse.org_id'', true), '''')::uuid)',t);
        EXECUTE format('CREATE POLICY backup_read ON change.%I FOR SELECT TO craftpulse_backup USING (true)',t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON change.%I TO craftpulse_app',t);
        EXECUTE format('GRANT SELECT ON change.%I TO craftpulse_backup',t);
    END LOOP;
END $$;
-- +goose StatementEnd

ALTER TABLE ingest.receipt DROP CONSTRAINT receipt_check1,
    ADD CONSTRAINT receipt_check1 CHECK (channel <> 'ci' OR
        (project_id IS NOT NULL AND (upload_token_id IS NOT NULL OR (requested_by IS NOT NULL AND scope_id IS NOT NULL AND connection_id IS NOT NULL))));

-- +goose Down
ALTER TABLE ingest.receipt DROP CONSTRAINT receipt_check1,
    ADD CONSTRAINT receipt_check1 CHECK (channel <> 'ci' OR (project_id IS NOT NULL AND upload_token_id IS NOT NULL)) NOT VALID;
DROP TABLE change.cloud_output, change.cloud_run, change.cloud_source, change.check_execution, change.cloud_heartbeat;
