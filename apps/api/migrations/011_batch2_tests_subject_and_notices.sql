-- Migration 011: Batch 2 — Test Subject & Coaching Notice Board with Strict Multi-Tenant RLS
-- Safe & idempotent: adds subject column on tests and creates notices table.

ALTER TABLE tests
    ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS notices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
    message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 2 AND 2000),
    priority TEXT NOT NULL DEFAULT 'general' CHECK (priority IN ('general', 'exam', 'holiday')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by_user_id UUID,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_notices_updated_at ON notices;
CREATE TRIGGER trg_notices_updated_at
    BEFORE UPDATE ON notices
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_notices_institute_active
    ON notices (institute_id, is_active, created_at DESC);

ALTER TABLE notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE notices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notices_tenant_policy ON notices;
CREATE POLICY notices_tenant_policy
    ON notices
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            is_active = TRUE
            AND (
                NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
            )
            AND EXISTS (
                SELECT 1
                FROM students AS s
                WHERE s.institute_id = notices.institute_id
                  AND s.is_active = TRUE
                  AND (
                      s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                      OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                      OR (
                          NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                          AND s.phone_e164 <> ''
                          AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                      )
                  )
                  AND (
                      notices.batch_id IS NULL
                      OR EXISTS (
                          SELECT 1
                          FROM batch_enrollments AS be
                          WHERE be.student_id = s.id
                            AND be.batch_id = notices.batch_id
                            AND be.institute_id = notices.institute_id
                      )
                  )
            )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
