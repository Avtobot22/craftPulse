-- +goose Up
CREATE TABLE normalize.production_observation (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    source text NOT NULL,
    external_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('deployment','incident')),
    occurred_at timestamptz NOT NULL,
    observed_at timestamptz NOT NULL,
    imported_at timestamptz NOT NULL,
    imported_by uuid NOT NULL,
    area_ids uuid[] NOT NULL CHECK (cardinality(area_ids) > 0),
    fact jsonb NOT NULL,
    PRIMARY KEY (organization_id, project_id, kind, source, external_id),
    FOREIGN KEY (organization_id, project_id) REFERENCES org.project (organization_id, id)
);
CREATE INDEX production_observation_window ON normalize.production_observation (organization_id, project_id, occurred_at);
ALTER TABLE normalize.production_observation ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON normalize.production_observation TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON normalize.production_observation FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE ON normalize.production_observation TO craftpulse_app;
GRANT SELECT ON normalize.production_observation TO craftpulse_backup;

-- +goose Down
DROP TABLE normalize.production_observation;
