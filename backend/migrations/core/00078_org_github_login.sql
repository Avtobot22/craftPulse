-- +goose Up
-- Older in-flight attempts do not have a target organization. Browsers restart these short-lived operations.
DELETE FROM auth.github_login_attempt;
ALTER TABLE auth.github_login_attempt ADD COLUMN organization_id uuid NOT NULL REFERENCES auth.login_route (organization_id) ON DELETE CASCADE;

-- +goose Down
DELETE FROM auth.github_login_attempt;
ALTER TABLE auth.github_login_attempt DROP COLUMN organization_id;
