-- Slice 1: Institutes, memberships, and row-level security (RLS)
-- Safe to run in Supabase Postgres or any PostgreSQL 15+ database.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS institutes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
    slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_institutes_updated_at ON institutes;
CREATE TRIGGER trg_institutes_updated_at
    BEFORE UPDATE ON institutes
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS institute_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'faculty', 'counselor', 'front_desk')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, user_id)
);

DROP TRIGGER IF EXISTS trg_institute_memberships_updated_at ON institute_memberships;
CREATE TRIGGER trg_institute_memberships_updated_at
    BEFORE UPDATE ON institute_memberships
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_institute_memberships_user_active
    ON institute_memberships (user_id)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_institute_memberships_institute_active
    ON institute_memberships (institute_id)
    WHERE is_active = TRUE;

-- Enable and force RLS so even table owners respect tenant boundaries in app sessions.
ALTER TABLE institutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE institutes FORCE ROW LEVEL SECURITY;

ALTER TABLE institute_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_memberships FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS institute_memberships_select_policy ON institute_memberships;
CREATE POLICY institute_memberships_select_policy
    ON institute_memberships
    FOR SELECT
    USING (
        (
            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
            AND user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
        )
        OR (
            institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        )
    );

DROP POLICY IF EXISTS institutes_select_policy ON institutes;
CREATE POLICY institutes_select_policy
    ON institutes
    FOR SELECT
    USING (
        id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
            AND EXISTS (
                SELECT 1
                FROM institute_memberships AS m
                WHERE m.institute_id = institutes.id
                  AND m.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  AND m.is_active = TRUE
            )
        )
    );

DROP POLICY IF EXISTS institutes_insert_policy ON institutes;
CREATE POLICY institutes_insert_policy
    ON institutes
    FOR INSERT
    WITH CHECK (
        NULLIF(current_setting('app.user_id', TRUE), '') IS NOT NULL
    );

DROP POLICY IF EXISTS institute_memberships_insert_policy ON institute_memberships;
CREATE POLICY institute_memberships_insert_policy
    ON institute_memberships
    FOR INSERT
    WITH CHECK (
        user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
        AND role = 'owner'
        AND NOT EXISTS (
            SELECT 1
            FROM institute_memberships AS existing
            WHERE existing.institute_id = institute_memberships.institute_id
        )
    );
