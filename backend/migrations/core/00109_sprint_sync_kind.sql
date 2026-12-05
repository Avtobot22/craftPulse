-- +goose Up
ALTER TABLE sync.state DROP CONSTRAINT state_data_kind_check, ADD CONSTRAINT state_data_kind_check CHECK (data_kind IN ('tasks', 'merge_requests', 'ci', 'reports', 'documents', 'accounts', 'permissions', 'sprints'));
ALTER TABLE sync.reconcile_run DROP CONSTRAINT reconcile_run_data_kind_check, ADD CONSTRAINT reconcile_run_data_kind_check CHECK (data_kind IN ('tasks', 'merge_requests', 'ci', 'reports', 'documents', 'accounts', 'permissions', 'sprints'));
-- +goose Down
DELETE FROM sync.state WHERE data_kind = 'sprints';
ALTER TABLE sync.state DROP CONSTRAINT state_data_kind_check, ADD CONSTRAINT state_data_kind_check CHECK (data_kind IN ('tasks', 'merge_requests', 'ci', 'reports', 'documents', 'accounts', 'permissions'));
DELETE FROM sync.reconcile_run WHERE data_kind = 'sprints';
ALTER TABLE sync.reconcile_run DROP CONSTRAINT reconcile_run_data_kind_check, ADD CONSTRAINT reconcile_run_data_kind_check CHECK (data_kind IN ('tasks', 'merge_requests', 'ci', 'reports', 'documents', 'accounts', 'permissions'));
