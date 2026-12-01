-- Migration 014: Step 4 - Student Monthly Fee Override, Previous Session Dues, and Academic Session History
-- Safe & idempotent: adds columns and academic_session_archives table with strict RLS.

ALTER TABLE students
    ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2);

ALTER TABLE student_fees
    ADD COLUMN IF NOT EXISTS is_previous_session_due BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS session_label TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_student_fees_prev_session
    ON student_fees (institute_id, student_id, is_previous_session_due)
    WHERE is_previous_session_due = TRUE;

CREATE TABLE IF NOT EXISTS academic_session_archives (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID,
    session_label TEXT NOT NULL CHECK (char_length(btrim(session_label)) BETWEEN 1 AND 120),
    old_batch_name TEXT NOT NULL DEFAULT '',
    new_batch_name TEXT NOT NULL DEFAULT '',
    archived_by_user_id UUID,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    summary_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_academic_session_archives_inst
    ON academic_session_archives (institute_id, archived_at DESC);

ALTER TABLE academic_session_archives ENABLE ROW LEVEL SECURITY;
ALTER TABLE academic_session_archives FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS academic_session_archives_tenant_policy ON academic_session_archives;
CREATE POLICY academic_session_archives_tenant_policy
    ON academic_session_archives
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.institute_id = academic_session_archives.institute_id
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
