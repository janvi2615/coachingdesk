-- Migration 015: Step 5 - SaaS 60-Day Free Trial, Subscriptions, Payment Logs & Super-Admin Support
-- Safe & idempotent: creates institute_subscriptions and subscription_payments with RLS.

CREATE TABLE IF NOT EXISTS institute_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL UNIQUE REFERENCES institutes(id) ON DELETE CASCADE,
    plan_code TEXT NOT NULL DEFAULT 'trial_60d',
    status TEXT NOT NULL DEFAULT 'trialing'
        CHECK (status IN ('trialing', 'active', 'expired', 'locked')),
    trial_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '60 days'),
    current_period_ends_at TIMESTAMPTZ,
    manual_lock BOOLEAN NOT NULL DEFAULT FALSE,
    razorpay_customer_id TEXT NOT NULL DEFAULT '',
    razorpay_subscription_id TEXT NOT NULL DEFAULT '',
    last_payment_id TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_institute_subscriptions_status
    ON institute_subscriptions (status, trial_ends_at);

CREATE TABLE IF NOT EXISTS subscription_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'razorpay'
        CHECK (provider IN ('razorpay', 'upi', 'manual')),
    order_id TEXT NOT NULL DEFAULT '',
    payment_id TEXT NOT NULL DEFAULT '',
    amount_inr NUMERIC(10, 2) NOT NULL CHECK (amount_inr >= 0),
    currency TEXT NOT NULL DEFAULT 'INR',
    status TEXT NOT NULL DEFAULT 'paid'
        CHECK (status IN ('created', 'paid', 'failed')),
    plan_code TEXT NOT NULL DEFAULT 'pro_monthly',
    paid_by_user_id UUID,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_payments_inst
    ON subscription_payments (institute_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_subscription_payments_payment_id
    ON subscription_payments (payment_id)
    WHERE payment_id <> '';

-- Backfill any existing institutes so every institute has a 60-day trial record.
INSERT INTO institute_subscriptions (
    institute_id,
    plan_code,
    status,
    trial_started_at,
    trial_ends_at,
    created_at,
    updated_at
)
SELECT
    i.id,
    'trial_60d',
    'trialing',
    COALESCE(i.created_at, now()),
    COALESCE(i.created_at, now()) + INTERVAL '60 days',
    now(),
    now()
FROM institutes AS i
ON CONFLICT (institute_id) DO NOTHING;

ALTER TABLE institute_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS institute_subscriptions_tenant_policy ON institute_subscriptions;
CREATE POLICY institute_subscriptions_tenant_policy
    ON institute_subscriptions
    FOR ALL
    USING (
        current_setting('app.super_admin', TRUE) = 'true'
        OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM students AS s
            WHERE s.institute_id = institute_subscriptions.institute_id
              AND (
                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
              )
        )
    )
    WITH CHECK (
        current_setting('app.super_admin', TRUE) = 'true'
        OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );

ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subscription_payments_tenant_policy ON subscription_payments;
CREATE POLICY subscription_payments_tenant_policy
    ON subscription_payments
    FOR ALL
    USING (
        current_setting('app.super_admin', TRUE) = 'true'
        OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    )
    WITH CHECK (
        current_setting('app.super_admin', TRUE) = 'true'
        OR institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
