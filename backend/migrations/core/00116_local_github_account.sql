-- +goose Up
ALTER TABLE auth.local_account ADD COLUMN github_id text CHECK (github_id ~ '^[1-9][0-9]{0,18}$');
CREATE UNIQUE INDEX local_account_github_uq ON auth.local_account (organization_id, github_id) WHERE github_id IS NOT NULL;

-- A local binding applies only in its organization. Older email-backed bindings
-- continue to work. Ambiguous owners are excluded from both login and source access.
CREATE VIEW auth.member_github_identity WITH (security_invoker = true) AS
SELECT organization_id, user_id, github_id FROM (
    SELECT candidates.*, count(*) OVER (PARTITION BY organization_id, github_id) AS owners FROM (
        SELECT organization_id, user_id, github_id FROM auth.local_account WHERE github_id IS NOT NULL
        UNION ALL
        SELECT m.organization_id, m.user_id, a.github_id
        FROM auth.account_membership m JOIN auth.account_identity a ON a.id = m.account_id
        WHERE a.github_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM auth.local_account l
            WHERE (l.organization_id,l.user_id) = (m.organization_id,m.user_id) AND l.github_id IS NOT NULL
        )
    ) candidates
) identities WHERE owners = 1;
GRANT SELECT ON auth.member_github_identity TO craftpulse_app;

-- +goose Down
DROP VIEW auth.member_github_identity;
ALTER TABLE auth.local_account DROP COLUMN github_id;
