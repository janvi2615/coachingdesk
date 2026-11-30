-- Part 1: Add 4-digit login_pin to students table for Mobile + PIN student/parent login.
-- Safe and idempotent to run on existing Supabase tables without breaking data.

ALTER TABLE students
    ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT '';

-- Backfill existing active/inactive students that do not have a 4-digit PIN yet.
UPDATE students
SET login_pin = LPAD(((floor(random() * 9000) + 1000)::int)::text, 4, '0')
WHERE login_pin = '' OR login_pin !~ '^[0-9]{4}$';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'students_login_pin_format_check'
    ) THEN
        ALTER TABLE students
            ADD CONSTRAINT students_login_pin_format_check
            CHECK (login_pin = '' OR login_pin ~ '^[0-9]{4}$');
    END IF;
END $$;
