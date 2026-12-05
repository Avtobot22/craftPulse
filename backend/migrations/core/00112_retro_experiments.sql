-- +goose Up
CREATE TABLE decision.retro_experiment (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    id uuid NOT NULL,
    confirmation_id uuid NOT NULL,
    experiment jsonb NOT NULL,
    resolution jsonb,
    PRIMARY KEY (organization_id, project_id, id),
    UNIQUE (organization_id, confirmation_id)
);

ALTER TABLE decision.retro_experiment ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON decision.retro_experiment TO craftpulse_app USING
    (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON decision.retro_experiment FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE (resolution) ON decision.retro_experiment TO craftpulse_app;
GRANT SELECT ON decision.retro_experiment TO craftpulse_backup;

-- +goose Down
DROP TABLE decision.retro_experiment;
