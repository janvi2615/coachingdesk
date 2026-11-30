-- Part 2: Multi-tenant custom UPI QR image, verification_pending status,
-- student payment proofs (UTR / screenshot), public fee payment link RLS,
-- and Supabase Storage bucket (`coachingdesk-assets`) setup.

ALTER TABLE institute_fee_settings
    ADD COLUMN IF NOT EXISTS upi_qr_image_url TEXT NOT NULL DEFAULT '';

ALTER TABLE student_fees
    ADD COLUMN IF NOT EXISTS utr_number TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS payment_proof_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS proof_submitted_at TIMESTAMPTZ;

-- Replace status check constraint to support `verification_pending`.
DO $$
DECLARE
    constraint_row RECORD;
BEGIN
    FOR constraint_row IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'student_fees'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE student_fees DROP CONSTRAINT %I', constraint_row.conname);
    END LOOP;

    ALTER TABLE student_fees
        ADD CONSTRAINT student_fees_status_check
        CHECK (status IN ('pending', 'verification_pending', 'paid'));
END $$;

-- Allow students to update their own fee row (for proof submission) and
-- allow reading/submitting via a specific shared payment link (`app.public_fee_id`).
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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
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
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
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

DROP POLICY IF EXISTS institutes_public_fee_select_policy ON institutes;
CREATE POLICY institutes_public_fee_select_policy
    ON institutes
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM student_fees AS sf
            WHERE sf.institute_id = institutes.id
              AND sf.id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        )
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
              AND sf.id = NULLIF(current_setting('app.public_fee_id', TRUE), '')::uuid
        )
    );

-- Idempotently ensure public Supabase Storage bucket & policies exist when running on Supabase.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'storage' AND table_name = 'buckets'
    ) THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES (
            'coachingdesk-assets',
            'coachingdesk-assets',
            TRUE,
            5242880,
            ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
        )
        ON CONFLICT (id) DO UPDATE
            SET public = TRUE,
                file_size_limit = 5242880;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'storage' AND table_name = 'objects'
    ) THEN
        DROP POLICY IF EXISTS coachingdesk_assets_public_read ON storage.objects;
        CREATE POLICY coachingdesk_assets_public_read
            ON storage.objects
            FOR SELECT
            USING (bucket_id = 'coachingdesk-assets');

        DROP POLICY IF EXISTS coachingdesk_assets_insert ON storage.objects;
        CREATE POLICY coachingdesk_assets_insert
            ON storage.objects
            FOR INSERT
            WITH CHECK (bucket_id = 'coachingdesk-assets');

        DROP POLICY IF EXISTS coachingdesk_assets_update ON storage.objects;
        CREATE POLICY coachingdesk_assets_update
            ON storage.objects
            FOR UPDATE
            USING (bucket_id = 'coachingdesk-assets');
    END IF;
END $$;
