-- +goose Up
CREATE TABLE normalize.sprint_version (
    organization_id uuid NOT NULL,
    area_id uuid NOT NULL,
    sprint_id uuid NOT NULL,
    board_native_id text NOT NULL,
    sprint_native_id text NOT NULL,
    known_seq bigint NOT NULL,
    receipt_id uuid NOT NULL,
    record_no integer NOT NULL,
    provenance text NOT NULL CHECK (provenance IN ('import', 'connector')),
    name text NOT NULL,
    goal text NOT NULL,
    state text NOT NULL CHECK (state IN ('future', 'active', 'closed')),
    timezone text NOT NULL,
    team_id uuid,
    start_at timestamptz,
    planned_end_at timestamptz,
    closed_at timestamptz,
    plan_complete boolean NOT NULL,
    history_through timestamptz,
    snapshot_at timestamptz,
    estimate_unit text NOT NULL,
    PRIMARY KEY (organization_id, receipt_id, record_no),
    FOREIGN KEY (organization_id, area_id) REFERENCES normalize.area (organization_id, area_id),
    FOREIGN KEY (organization_id, team_id) REFERENCES org.team (organization_id, id)
);
CREATE INDEX sprint_version_current_idx ON normalize.sprint_version (organization_id, area_id, sprint_id, known_seq DESC, record_no DESC);
CREATE INDEX sprint_version_id_idx ON normalize.sprint_version (organization_id, sprint_id);

CREATE TABLE normalize.sprint_event (
    organization_id uuid NOT NULL,
    area_id uuid NOT NULL,
    sprint_id uuid NOT NULL,
    native_id text NOT NULL,
    task_native_id text NOT NULL,
    known_seq bigint NOT NULL,
    receipt_id uuid NOT NULL,
    record_no integer NOT NULL,
    event_at timestamptz NOT NULL,
    source_order integer NOT NULL CHECK (source_order >= 0),
    kind text NOT NULL CHECK (kind IN ('added', 'removed', 'status', 'estimate', 'observed')),
    status text NOT NULL CHECK (status IN ('', 'open', 'completed', 'cancelled')),
    estimate double precision,
    PRIMARY KEY (organization_id, receipt_id, record_no),
    FOREIGN KEY (organization_id, area_id) REFERENCES normalize.area (organization_id, area_id)
);
CREATE INDEX sprint_event_current_idx ON normalize.sprint_event (organization_id, sprint_id, native_id, known_seq DESC, record_no DESC);

ALTER TABLE normalize.sprint_version ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON normalize.sprint_version TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON normalize.sprint_version FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON normalize.sprint_version TO craftpulse_app;
GRANT SELECT ON normalize.sprint_version TO craftpulse_backup;

ALTER TABLE normalize.sprint_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON normalize.sprint_event TO craftpulse_app
    USING (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('craftpulse.org_id', true), '')::uuid);
CREATE POLICY backup_read ON normalize.sprint_event FOR SELECT TO craftpulse_backup USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON normalize.sprint_event TO craftpulse_app;
GRANT SELECT ON normalize.sprint_event TO craftpulse_backup;

-- +goose Down
DROP TABLE normalize.sprint_event;
DROP TABLE normalize.sprint_version;
