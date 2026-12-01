-- Migration 013: AI Paper Exam Mode, Answer Key Release, and Scheduled Time-Lock
-- Safe & idempotent: adds paper_mode, answer_key_released, scheduled_start_at, and scheduled_end_at to ai_practice_papers.

ALTER TABLE ai_practice_papers
    ADD COLUMN IF NOT EXISTS paper_mode TEXT NOT NULL DEFAULT 'practice';

ALTER TABLE ai_practice_papers
    ADD COLUMN IF NOT EXISTS answer_key_released BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE ai_practice_papers
    ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ;

ALTER TABLE ai_practice_papers
    ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ;

DO $$
DECLARE
    constraint_row RECORD;
BEGIN
    FOR constraint_row IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'ai_practice_papers'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%paper_mode%'
    LOOP
        EXECUTE format(
            'ALTER TABLE ai_practice_papers DROP CONSTRAINT %I',
            constraint_row.conname
        );
    END LOOP;

    ALTER TABLE ai_practice_papers
        ADD CONSTRAINT ai_practice_papers_paper_mode_check
        CHECK (paper_mode IN ('practice', 'exam'));

    FOR constraint_row IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'ai_practice_papers'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%scheduled_end_at%'
    LOOP
        EXECUTE format(
            'ALTER TABLE ai_practice_papers DROP CONSTRAINT %I',
            constraint_row.conname
        );
    END LOOP;

    ALTER TABLE ai_practice_papers
        ADD CONSTRAINT ai_practice_papers_schedule_window_check
        CHECK (
            scheduled_end_at IS NULL
            OR scheduled_start_at IS NULL
            OR scheduled_end_at > scheduled_start_at
        );
END $$;
