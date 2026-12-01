-- Migration 016: Production Billing - Allow pending_verification & rejected statuses
-- Safe & idempotent: updates status CHECK constraints on institute_subscriptions and subscription_payments.

DO $$
DECLARE
    constraint_row RECORD;
BEGIN
    IF to_regclass('public.institute_subscriptions') IS NOT NULL THEN
        FOR constraint_row IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'institute_subscriptions'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%status%'
        LOOP
            EXECUTE format(
                'ALTER TABLE institute_subscriptions DROP CONSTRAINT %I',
                constraint_row.conname
            );
        END LOOP;

        ALTER TABLE institute_subscriptions
            ADD CONSTRAINT institute_subscriptions_status_check
            CHECK (status IN ('trialing', 'active', 'pending_verification', 'expired', 'locked'));
    END IF;

    IF to_regclass('public.subscription_payments') IS NOT NULL THEN
        FOR constraint_row IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'subscription_payments'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%status%'
        LOOP
            EXECUTE format(
                'ALTER TABLE subscription_payments DROP CONSTRAINT %I',
                constraint_row.conname
            );
        END LOOP;

        ALTER TABLE subscription_payments
            ADD CONSTRAINT subscription_payments_status_check
            CHECK (status IN ('created', 'pending_verification', 'paid', 'failed', 'rejected'));
    END IF;
END $$;
