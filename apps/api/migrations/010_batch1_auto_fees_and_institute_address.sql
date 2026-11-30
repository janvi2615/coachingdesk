-- Migration 010: Automated Monthly Fee Generator Settings & Institute Address for PDF Receipts
-- Safe & idempotent: adds institute address and monthly auto-fee configuration fields.

ALTER TABLE institutes
    ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';

ALTER TABLE institute_fee_settings
    ADD COLUMN IF NOT EXISTS auto_generate_monthly_fees BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE institute_fee_settings
    ADD COLUMN IF NOT EXISTS fee_due_day INTEGER NOT NULL DEFAULT 10;

CREATE INDEX IF NOT EXISTS idx_student_fees_inst_month
    ON student_fees (institute_id, student_id, billing_month);
