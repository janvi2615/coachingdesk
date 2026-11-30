-- Stage 4: Institute UPI settings, Student Fees & Receipts, and AI Practice Papers with RLS.

CREATE TABLE IF NOT EXISTS institute_fee_settings (
    institute_id UUID PRIMARY KEY REFERENCES institutes(id) ON DELETE CASCADE,
    upi_id TEXT NOT NULL DEFAULT '',
    upi_payee_name TEXT NOT NULL DEFAULT '',
    default_monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (default_monthly_fee >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_institute_fee_settings_updated_at ON institute_fee_settings;
CREATE TRIGGER trg_institute_fee_settings_updated_at
    BEFORE UPDATE ON institute_fee_settings
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS student_fees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    fee_label TEXT NOT NULL CHECK (char_length(btrim(fee_label)) BETWEEN 2 AND 120),
    billing_month TEXT NOT NULL DEFAULT '',
    amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
    due_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
    paid_at TIMESTAMPTZ,
    payment_mode TEXT NOT NULL DEFAULT '' CHECK (payment_mode IN ('', 'upi', 'cash', 'bank')),
    receipt_number TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_student_fees_updated_at ON student_fees;
CREATE TRIGGER trg_student_fees_updated_at
    BEFORE UPDATE ON student_fees
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_student_fees_institute_status
    ON student_fees (institute_id, status, due_date DESC);

CREATE INDEX IF NOT EXISTS idx_student_fees_student
    ON student_fees (student_id, due_date DESC);

CREATE TABLE IF NOT EXISTS ai_practice_papers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 180),
    class_level TEXT NOT NULL CHECK (char_length(btrim(class_level)) BETWEEN 1 AND 80),
    subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 2 AND 80),
    topic TEXT NOT NULL CHECK (char_length(btrim(topic)) BETWEEN 2 AND 160),
    question_type TEXT NOT NULL CHECK (question_type IN ('mcq', 'short_answer', 'long_answer', 'mixed')),
    difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'exam_level')),
    total_marks INTEGER NOT NULL CHECK (total_marks > 0),
    questions_json JSONB NOT NULL,
    generator_source TEXT NOT NULL DEFAULT 'smart_template',
    created_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_ai_practice_papers_updated_at ON ai_practice_papers;
CREATE TRIGGER trg_ai_practice_papers_updated_at
    BEFORE UPDATE ON ai_practice_papers
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_ai_practice_papers_batch
    ON ai_practice_papers (batch_id, created_at DESC);

-- Enable and force RLS on every Stage 4 table.
ALTER TABLE institute_fee_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_fee_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE student_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_fees FORCE ROW LEVEL SECURITY;

ALTER TABLE ai_practice_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_practice_papers FORCE ROW LEVEL SECURITY;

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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

DROP POLICY IF EXISTS student_fees_tenant_policy ON student_fees;
CREATE POLICY student_fees_tenant_policy
    ON student_fees
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.id = student_fees.student_id
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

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
            WHERE be.batch_id = ai_practice_papers.batch_id
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
