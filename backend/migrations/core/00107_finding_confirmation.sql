-- +goose Up
CREATE TABLE change.finding_confirmation (
    organization_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT uuidv7(),
    finding_id uuid NOT NULL,
    report_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    known_seq bigint NOT NULL CHECK (known_seq > 0),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, idempotency_key),
    UNIQUE (organization_id, finding_id, report_id),
    FOREIGN KEY (organization_id, finding_id) REFERENCES change.finding_identity (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, report_id) REFERENCES normalize.report (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX finding_confirmation_timeline_idx ON change.finding_confirmation (organization_id, finding_id, occurred_at DESC, known_seq DESC);
ALTER TABLE change.finding_confirmation ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON change.finding_confirmation TO craftpulse_app USING
    (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON change.finding_confirmation FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT ON change.finding_confirmation TO craftpulse_app;
GRANT SELECT ON change.finding_confirmation TO craftpulse_backup;

-- +goose Down
DROP TABLE change.finding_confirmation;
