-- Staff Direct Login: store 4-digit PIN & phone on staff_invites and institute_memberships
-- so invited teachers can log in immediately via Email+Password (Supabase Admin) or Mobile+PIN.

ALTER TABLE staff_invites
    ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT '';

UPDATE staff_invites
SET login_pin = LPAD(((floor(random() * 9000) + 1000)::int)::text, 4, '0')
WHERE login_pin = '' OR login_pin !~ '^[0-9]{4}$';

ALTER TABLE institute_memberships
    ADD COLUMN IF NOT EXISTS phone_e164 TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT '';

-- Allow staff PIN login lookups by app.user_phone on staff_invites and institute_memberships.
DROP POLICY IF EXISTS staff_invites_tenant_policy ON staff_invites;
CREATE POLICY staff_invites_tenant_policy
    ON staff_invites
    FOR ALL
    USING (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR lower(email) = lower(NULLIF(current_setting('app.user_email', TRUE), ''))
        OR (
            phone_e164 <> ''
            AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
        )
    )
    WITH CHECK (
        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            phone_e164 <> ''
            AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
        )
    );

DROP POLICY IF EXISTS institute_memberships_select_policy ON institute_memberships;
CREATE POLICY institute_memberships_select_policy
    ON institute_memberships
    FOR SELECT
    USING (
        (
            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
            AND (
                user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                OR (
                    phone_e164 <> ''
                    AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                )
            )
        )
        OR (
            institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        )
    );

DROP POLICY IF EXISTS institute_memberships_insert_policy ON institute_memberships;
CREATE POLICY institute_memberships_insert_policy
    ON institute_memberships
    FOR INSERT
    WITH CHECK (
        user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
        OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR (
            phone_e164 <> ''
            AND phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
        )
    );
