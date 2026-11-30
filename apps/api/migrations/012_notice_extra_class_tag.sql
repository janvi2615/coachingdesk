-- Migration 012: Add 'extra_class' tag to notices.priority check constraint
-- Safe & idempotent: drops existing priority check constraint and recreates it with 'extra_class'.

DO $$
DECLARE
    constraint_row RECORD;
BEGIN
    FOR constraint_row IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'notices'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%priority%'
    LOOP
        EXECUTE format(
            'ALTER TABLE notices DROP CONSTRAINT %I',
            constraint_row.conname
        );
    END LOOP;

    ALTER TABLE notices
        ADD CONSTRAINT notices_priority_check
        CHECK (priority IN ('general', 'exam', 'holiday', 'extra_class'));
END $$;
