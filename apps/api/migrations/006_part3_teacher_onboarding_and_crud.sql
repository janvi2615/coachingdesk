-- Part 3: Teacher invite batch assignment, batch monthly_fee,
-- PDF support in Supabase Storage bucket, and owner/staff CRUD RLS policies.

ALTER TABLE batches
    ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2);

ALTER TABLE staff_invites
    ADD COLUMN IF NOT EXISTS assigned_batch_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Allow owners/admins to update/delete institute memberships (and user to sync own name/email).
DROP POLICY IF EXISTS institute_memberships_update_policy ON institute_memberships;
CREATE POLICY institute_memberships_update_policy
    ON institute_memberships
    FOR UPDATE
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
    );

DROP POLICY IF EXISTS institute_memberships_delete_policy ON institute_memberships;
CREATE POLICY institute_memberships_delete_policy
    ON institute_memberships
    FOR DELETE
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

-- Allow public invite context lookup on pending staff_invites & institute name by inviteEmail/instituteId.
DROP POLICY IF EXISTS staff_invites_public_context_policy ON staff_invites;
CREATE POLICY staff_invites_public_context_policy
    ON staff_invites
    FOR SELECT
    USING (
        institute_id = NULLIF(current_setting('app.public_invite_institute_id', TRUE), '')::uuid
        AND lower(email) = lower(NULLIF(current_setting('app.user_email', TRUE), ''))
    );

DROP POLICY IF EXISTS institutes_public_invite_select_policy ON institutes;
CREATE POLICY institutes_public_invite_select_policy
    ON institutes
    FOR SELECT
    USING (
        id = NULLIF(current_setting('app.public_invite_institute_id', TRUE), '')::uuid
    );

-- Allow PDF uploads (up to 10 MB) alongside images in `coachingdesk-assets`.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'storage' AND table_name = 'buckets'
    ) THEN
        UPDATE storage.buckets
        SET public = TRUE,
            file_size_limit = 10485760,
            allowed_mime_types = ARRAY[
                'image/png',
                'image/jpeg',
                'image/webp',
                'image/gif',
                'application/pdf'
            ]
        WHERE id = 'coachingdesk-assets';
    END IF;
END $$;
