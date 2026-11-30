-- Stage 3: Batches, staff invites, students, enrollments, 10-second attendance,
-- tests/marks, and study materials with strict multi-tenant RLS.

ALTER TABLE institute_memberships
    ADD COLUMN IF NOT EXISTS display_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS staff_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120),
    email TEXT NOT NULL CHECK (char_length(btrim(email)) BETWEEN 3 AND 255),
    phone_e164 TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('admin', 'faculty', 'counselor', 'front_desk')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
    invited_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, email)
);

DROP TRIGGER IF EXISTS trg_staff_invites_updated_at ON staff_invites;
CREATE TRIGGER trg_staff_invites_updated_at
    BEFORE UPDATE ON staff_invites
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
    subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 2 AND 80),
    schedule_text TEXT NOT NULL DEFAULT '',
    teacher_user_id UUID,
    teacher_name TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_batches_updated_at ON batches;
CREATE TRIGGER trg_batches_updated_at
    BEFORE UPDATE ON batches
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_batches_institute_active
    ON batches (institute_id)
    WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120),
    phone_e164 TEXT NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
    parent_name TEXT NOT NULL DEFAULT '',
    parent_phone_e164 TEXT NOT NULL DEFAULT '',
    roll_number TEXT NOT NULL DEFAULT '',
    user_id UUID,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, phone_e164)
);

DROP TRIGGER IF EXISTS trg_students_updated_at ON students;
CREATE TRIGGER trg_students_updated_at
    BEFORE UPDATE ON students
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_students_institute_active
    ON students (institute_id)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_students_phone
    ON students (phone_e164)
    WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS batch_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (batch_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_batch_enrollments_batch
    ON batch_enrollments (batch_id);

CREATE INDEX IF NOT EXISTS idx_batch_enrollments_student
    ON batch_enrollments (student_id);

CREATE TABLE IF NOT EXISTS attendance_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    attendance_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late')),
    marked_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (batch_id, student_id, attendance_date)
);

DROP TRIGGER IF EXISTS trg_attendance_records_updated_at ON attendance_records;
CREATE TRIGGER trg_attendance_records_updated_at
    BEFORE UPDATE ON attendance_records
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_attendance_batch_date
    ON attendance_records (batch_id, attendance_date);

CREATE TABLE IF NOT EXISTS tests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 140),
    test_date DATE NOT NULL,
    max_marks NUMERIC(6, 2) NOT NULL CHECK (max_marks > 0),
    created_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_tests_updated_at ON tests;
CREATE TRIGGER trg_tests_updated_at
    BEFORE UPDATE ON tests
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_tests_batch_date
    ON tests (batch_id, test_date DESC);

CREATE TABLE IF NOT EXISTS test_marks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    test_id UUID NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    marks_obtained NUMERIC(6, 2) NOT NULL CHECK (marks_obtained >= 0),
    remarks TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (test_id, student_id)
);

DROP TRIGGER IF EXISTS trg_test_marks_updated_at ON test_marks;
CREATE TRIGGER trg_test_marks_updated_at
    BEFORE UPDATE ON test_marks
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_test_marks_student
    ON test_marks (student_id);

CREATE TABLE IF NOT EXISTS study_materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
    material_type TEXT NOT NULL CHECK (material_type IN ('notes', 'sample_paper', 'homework')),
    description TEXT NOT NULL DEFAULT '',
    resource_url TEXT NOT NULL DEFAULT '',
    created_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_study_materials_updated_at ON study_materials;
CREATE TRIGGER trg_study_materials_updated_at
    BEFORE UPDATE ON study_materials
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_study_materials_batch
    ON study_materials (batch_id, created_at DESC);

-- Enable and force RLS on every new tenant table.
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

-- Tenant-scoped policies when app.institute_id is set.
DROP POLICY IF EXISTS staff_invites_tenant_policy ON staff_invites;
CREATE POLICY staff_invites_tenant_policy
    ON staff_invites
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR lower(email) = lower(NULLIF(current_setting('app.user_email', TRUE), ''))
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

DROP POLICY IF EXISTS students_tenant_policy ON students;
CREATE POLICY students_tenant_policy
    ON students
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
        OR phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
            WHERE be.batch_id = study_materials.batch_id
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
