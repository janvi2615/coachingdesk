-- Migration 009: SECURITY DEFINER PIN Login RPC Functions & Last-10-Digit Phone Normalization
-- Allows unauthenticated Student/Parent and Teacher/Staff PIN verification without loosening
-- strict table-level RLS policies on students, staff_invites, and institute_memberships.

-- Backfill phone_e164 and login_pin on active memberships from matching staff_invites when missing.
UPDATE institute_memberships AS m
SET phone_e164 = CASE WHEN m.phone_e164 = '' THEN i.phone_e164 ELSE m.phone_e164 END,
    login_pin = CASE WHEN m.login_pin = '' THEN i.login_pin ELSE m.login_pin END
FROM staff_invites AS i
WHERE m.institute_id = i.institute_id
  AND lower(m.email) = lower(i.email)
  AND (m.phone_e164 = '' OR m.login_pin = '');

-- 1. Student / Parent 4-Digit PIN Verification RPC (matches last 10 digits on student or parent phone)
DROP FUNCTION IF EXISTS verify_student_pin_login(TEXT, TEXT);
CREATE OR REPLACE FUNCTION verify_student_pin_login(
    p_phone TEXT,
    p_pin TEXT
)
RETURNS TABLE (
    id UUID,
    institute_id UUID,
    full_name TEXT,
    phone_e164 TEXT,
    parent_name TEXT,
    parent_phone_e164 TEXT,
    roll_number TEXT,
    course TEXT,
    login_pin TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_digits TEXT;
    v_last10 TEXT;
    v_pin TEXT;
BEGIN
    v_digits := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
    v_pin := btrim(COALESCE(p_pin, ''));

    IF length(v_digits) < 10 OR v_pin !~ '^[0-9]{4}$' THEN
        RETURN;
    END IF;

    v_last10 := right(v_digits, 10);

    RETURN QUERY
    SELECT
        s.id,
        s.institute_id,
        s.full_name,
        s.phone_e164,
        s.parent_name,
        s.parent_phone_e164,
        s.roll_number,
        COALESCE(s.course, ''),
        s.login_pin
    FROM students AS s
    WHERE s.is_active = TRUE
      AND s.login_pin = v_pin
      AND (
          (
              length(regexp_replace(COALESCE(s.phone_e164, ''), '\D', '', 'g')) >= 10
              AND right(regexp_replace(COALESCE(s.phone_e164, ''), '\D', '', 'g'), 10) = v_last10
          )
          OR (
              length(regexp_replace(COALESCE(s.parent_phone_e164, ''), '\D', '', 'g')) >= 10
              AND right(regexp_replace(COALESCE(s.parent_phone_e164, ''), '\D', '', 'g'), 10) = v_last10
          )
      )
    ORDER BY
        CASE
            WHEN length(regexp_replace(COALESCE(s.phone_e164, ''), '\D', '', 'g')) >= 10
             AND right(regexp_replace(COALESCE(s.phone_e164, ''), '\D', '', 'g'), 10) = v_last10
            THEN 0
            ELSE 1
        END,
        s.created_at ASC
    LIMIT 1;
END;
$$;

-- 2. Teacher / Staff 4-Digit PIN Verification RPC (checks memberships and activates pending invites)
DROP FUNCTION IF EXISTS verify_staff_pin_login(TEXT, TEXT);
CREATE OR REPLACE FUNCTION verify_staff_pin_login(
    p_phone TEXT,
    p_pin TEXT
)
RETURNS TABLE (
    user_id UUID,
    full_name TEXT,
    email TEXT,
    phone_e164 TEXT,
    institute_id UUID,
    role TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_digits TEXT;
    v_last10 TEXT;
    v_pin TEXT;
    v_now TIMESTAMPTZ := now();
    v_member RECORD;
    v_primary_invite RECORD;
    v_inv RECORD;
    v_resolved_user_id UUID;
    v_resolved_name TEXT;
    v_resolved_phone TEXT;
    v_existing_member RECORD;
    v_batch_id_text TEXT;
BEGIN
    v_digits := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
    v_pin := btrim(COALESCE(p_pin, ''));

    IF length(v_digits) < 10 OR v_pin !~ '^[0-9]{4}$' THEN
        RETURN;
    END IF;

    v_last10 := right(v_digits, 10);

    -- Check active memberships first
    SELECT
        m.user_id,
        COALESCE(NULLIF(btrim(m.display_name), ''), initcap(replace(split_part(m.email, '@', 1), '.', ' ')), 'Teacher') AS resolved_name,
        m.email,
        CASE WHEN m.phone_e164 <> '' THEN m.phone_e164 ELSE '+91' || v_last10 END AS resolved_phone,
        m.institute_id,
        m.role
    INTO v_member
    FROM institute_memberships AS m
    WHERE m.is_active = TRUE
      AND m.login_pin = v_pin
      AND length(regexp_replace(COALESCE(m.phone_e164, ''), '\D', '', 'g')) >= 10
      AND right(regexp_replace(COALESCE(m.phone_e164, ''), '\D', '', 'g'), 10) = v_last10
    ORDER BY m.created_at ASC
    LIMIT 1;

    IF FOUND THEN
        RETURN QUERY
        SELECT
            v_member.user_id,
            v_member.resolved_name::TEXT,
            v_member.email,
            v_member.resolved_phone::TEXT,
            v_member.institute_id,
            v_member.role;
        RETURN;
    END IF;

    -- Fall back to staff_invites matching last 10 digits + PIN and activate membership cleanly
    SELECT *
    INTO v_primary_invite
    FROM staff_invites AS i
    WHERE i.login_pin = v_pin
      AND length(regexp_replace(COALESCE(i.phone_e164, ''), '\D', '', 'g')) >= 10
      AND right(regexp_replace(COALESCE(i.phone_e164, ''), '\D', '', 'g'), 10) = v_last10
    ORDER BY i.created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT m.user_id
    INTO v_resolved_user_id
    FROM institute_memberships AS m
    WHERE lower(m.email) = lower(v_primary_invite.email)
    ORDER BY m.created_at ASC
    LIMIT 1;

    IF v_resolved_user_id IS NULL THEN
        v_resolved_user_id := v_primary_invite.id;
    END IF;

    v_resolved_name := COALESCE(
        NULLIF(btrim(v_primary_invite.full_name), ''),
        NULLIF(initcap(replace(split_part(v_primary_invite.email, '@', 1), '.', ' ')), ''),
        'Teacher'
    );
    v_resolved_phone := CASE
        WHEN v_primary_invite.phone_e164 <> '' THEN v_primary_invite.phone_e164
        ELSE '+91' || v_last10
    END;

    FOR v_inv IN
        SELECT *
        FROM staff_invites AS i
        WHERE i.login_pin = v_pin
          AND length(regexp_replace(COALESCE(i.phone_e164, ''), '\D', '', 'g')) >= 10
          AND right(regexp_replace(COALESCE(i.phone_e164, ''), '\D', '', 'g'), 10) = v_last10
        ORDER BY i.created_at ASC
    LOOP
        SELECT *
        INTO v_existing_member
        FROM institute_memberships AS m
        WHERE m.institute_id = v_inv.institute_id
          AND (m.user_id = v_resolved_user_id OR lower(m.email) = lower(v_inv.email))
        LIMIT 1;

        IF FOUND THEN
            v_resolved_user_id := v_existing_member.user_id;
            UPDATE institute_memberships
            SET is_active = TRUE,
                role = v_inv.role,
                phone_e164 = v_resolved_phone,
                login_pin = v_inv.login_pin,
                display_name = CASE WHEN v_resolved_name <> '' THEN v_resolved_name ELSE display_name END,
                updated_at = v_now
            WHERE institute_memberships.id = v_existing_member.id;
        ELSE
            INSERT INTO institute_memberships (
                id,
                institute_id,
                user_id,
                role,
                display_name,
                email,
                phone_e164,
                login_pin,
                is_active,
                created_at,
                updated_at
            )
            VALUES (
                gen_random_uuid(),
                v_inv.institute_id,
                v_resolved_user_id,
                v_inv.role,
                v_resolved_name,
                v_inv.email,
                v_resolved_phone,
                v_inv.login_pin,
                TRUE,
                v_now,
                v_now
            );
        END IF;

        IF v_inv.assigned_batch_ids IS NOT NULL AND jsonb_typeof(v_inv.assigned_batch_ids) = 'array' THEN
            FOR v_batch_id_text IN
                SELECT jsonb_array_elements_text(v_inv.assigned_batch_ids)
            LOOP
                IF v_batch_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                    UPDATE batches
                    SET teacher_user_id = v_resolved_user_id,
                        teacher_name = v_resolved_name,
                        updated_at = v_now
                    WHERE batches.id = v_batch_id_text::uuid
                      AND batches.institute_id = v_inv.institute_id
                      AND batches.is_active = TRUE;
                END IF;
            END LOOP;
        END IF;

        UPDATE staff_invites
        SET status = 'accepted',
            updated_at = v_now
        WHERE staff_invites.id = v_inv.id;
    END LOOP;

    RETURN QUERY
    SELECT
        v_resolved_user_id,
        v_resolved_name::TEXT,
        v_primary_invite.email,
        v_resolved_phone::TEXT,
        v_primary_invite.institute_id,
        v_primary_invite.role;
END;
$$;

-- Restrict direct PUBLIC execution and grant cleanly to Supabase anon & authenticated roles.
REVOKE ALL ON FUNCTION verify_student_pin_login(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION verify_staff_pin_login(TEXT, TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        GRANT EXECUTE ON FUNCTION verify_student_pin_login(TEXT, TEXT) TO anon;
        GRANT EXECUTE ON FUNCTION verify_staff_pin_login(TEXT, TEXT) TO anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT EXECUTE ON FUNCTION verify_student_pin_login(TEXT, TEXT) TO authenticated;
        GRANT EXECUTE ON FUNCTION verify_staff_pin_login(TEXT, TEXT) TO authenticated;
    END IF;
END $$;
