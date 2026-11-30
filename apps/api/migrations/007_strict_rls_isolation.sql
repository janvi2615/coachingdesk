-- Migration 007: Strict Multi-Tenant RLS Data Isolation & Student Course Profile Field
-- Safe & idempotent: adds missing student profile column and tightens Row-Level Security
-- across every CoachingDesk table to guarantee zero cross-institute leakage.

ALTER TABLE students
    ADD COLUMN IF NOT EXISTS course TEXT NOT NULL DEFAULT '';

-- Ensure RLS is enabled and forced across all tenant-scoped tables.
ALTER TABLE institutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE institutes FORCE ROW LEVEL SECURITY;

ALTER TABLE institute_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE staff_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_invites FORCE ROW LEVEL SECURITY;

ALTER TABLE batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE batches FORCE ROW LEVEL SECURITY;

ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE students FORCE ROW LEVEL SECURITY;

ALTER TABLE batch_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_enrollments FORCE ROW LEVEL SECURITY;

ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records FORCE ROW LEVEL SECURITY;

ALTER TABLE tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE tests FORCE ROW LEVEL SECURITY;

ALTER TABLE test_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_marks FORCE ROW LEVEL SECURITY;

ALTER TABLE study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_materials FORCE ROW LEVEL SECURITY;

ALTER TABLE institute_fee_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_fee_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE student_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_fees FORCE ROW LEVEL SECURITY;

ALTER TABLE ai_practice_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_practice_papers FORCE ROW LEVEL SECURITY;

-- 1. Students: strict institute_id + authenticated student_id/user_id isolation.
DROP POLICY IF EXISTS students_tenant_policy ON students;
CREATE POLICY students_tenant_policy
    ON students
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            (
                NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
            )
            AND (
                id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                OR user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                OR (
                    NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                    AND phone_e164 <> ''
                    AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                )
            )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

DROP POLICY IF EXISTS students_public_fee_select_policy ON students;
CREATE POLICY students_public_fee_select_policy
    ON students
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM student_fees AS sf
            WHERE sf.student_id = students.id
              AND sf.institute_id = students.institute_id
              AND sf.id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        )
    );

-- 2. Batches: staff of institute OR actively enrolled student of SAME institute.
DROP POLICY IF EXISTS batches_tenant_policy ON batches;
CREATE POLICY batches_tenant_policy
    ON batches
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM batch_enrollments AS be
            JOIN students AS s ON s.id = be.student_id
            WHERE be.batch_id = batches.id
              AND be.institute_id = batches.institute_id
              AND s.institute_id = batches.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 3. Batch Enrollments: must match both institute_id and student.institute_id.
DROP POLICY IF EXISTS batch_enrollments_tenant_policy ON batch_enrollments;
CREATE POLICY batch_enrollments_tenant_policy
    ON batch_enrollments
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = batch_enrollments.student_id
              AND s.institute_id = batch_enrollments.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 4. Attendance Records: strict institute_id + own student record.
DROP POLICY IF EXISTS attendance_records_tenant_policy ON attendance_records;
CREATE POLICY attendance_records_tenant_policy
    ON attendance_records
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = attendance_records.student_id
              AND s.institute_id = attendance_records.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 5. Tests & Test Marks: strict institute_id + enrolled student / own marks.
DROP POLICY IF EXISTS tests_tenant_policy ON tests;
CREATE POLICY tests_tenant_policy
    ON tests
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM batch_enrollments AS be
            JOIN students AS s ON s.id = be.student_id
            WHERE be.batch_id = tests.batch_id
              AND be.institute_id = tests.institute_id
              AND s.institute_id = tests.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

DROP POLICY IF EXISTS test_marks_tenant_policy ON test_marks;
CREATE POLICY test_marks_tenant_policy
    ON test_marks
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = test_marks.student_id
              AND s.institute_id = test_marks.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 6. Study Materials (Notes & Papers): strict institute_id AND student batch_id.
DROP POLICY IF EXISTS study_materials_tenant_policy ON study_materials;
CREATE POLICY study_materials_tenant_policy
    ON study_materials
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM batch_enrollments AS be
            JOIN students AS s ON s.id = be.student_id
            WHERE (
                (be.batch_id = study_materials.batch_id AND be.institute_id = study_materials.institute_id)
                OR study_materials.batch_id IS NULL
            )
              AND s.institute_id = study_materials.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 7. AI Practice Papers: strict institute_id AND student batch_id.
DROP POLICY IF EXISTS ai_practice_papers_tenant_policy ON ai_practice_papers;
CREATE POLICY ai_practice_papers_tenant_policy
    ON ai_practice_papers
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM batch_enrollments AS be
            JOIN students AS s ON s.id = be.student_id
            WHERE (
                (be.batch_id = ai_practice_papers.batch_id AND be.institute_id = ai_practice_papers.institute_id)
                OR ai_practice_papers.batch_id IS NULL
            )
              AND s.institute_id = ai_practice_papers.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 8. Student Fees & Fee Settings: strict institute_id + student ownership + public payment link.
DROP POLICY IF EXISTS student_fees_tenant_policy ON student_fees;
CREATE POLICY student_fees_tenant_policy
    ON student_fees
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = student_fees.student_id
              AND s.institute_id = student_fees.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = student_fees.student_id
              AND s.institute_id = student_fees.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
    );

DROP POLICY IF EXISTS institute_fee_settings_tenant_policy ON institute_fee_settings;
CREATE POLICY institute_fee_settings_tenant_policy
    ON institute_fee_settings
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.institute_id = institute_fee_settings.institute_id
              AND s.is_active = TRUE
              AND (
                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                  OR s.institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
              )
              AND (
                  s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                  OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR (
                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                      AND s.phone_e164 <> ''
                      AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                  )
              )
        )
        OR EXISTS (
            SELECT 1
            FROM student_fees AS sf
            WHERE sf.institute_id = institute_fee_settings.institute_id
              AND sf.id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- 9. Staff invites & Institutes: strict institute isolation when app.institute_id is bound.
DROP POLICY IF EXISTS staff_invites_tenant_policy ON staff_invites;
CREATE POLICY staff_invites_tenant_policy
    ON staff_invites
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
            AND (
                lower(email) = lower(NULLIF(current_setting('app.user_email', TRUE), ''))
                OR (
                    phone_e164 <> ''
                    AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                )
            )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
            AND (
                lower(email) = lower(NULLIF(current_setting('app.user_email', TRUE), ''))
                OR (
                    phone_e164 <> ''
                    AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                )
            )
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
            AND (
                EXISTS (
                    SELECT 1
                    FROM institute_memberships AS m
                    WHERE m.institute_id = institutes.id
                      AND m.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                      AND m.is_active = TRUE
                )
                OR EXISTS (
                    SELECT 1
                    FROM students AS s
                    WHERE s.institute_id = institutes.id
                      AND s.is_active = TRUE
                      AND (
                          s.id = NULLIF(current_setting('app.student_id', TRUE), '')::uuid
                          OR s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                          OR (
                              s.phone_e164 <> ''
                              AND s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                          )
                      )
                )
            )
        )
    );
