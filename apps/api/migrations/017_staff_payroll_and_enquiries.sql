-- Migration 017: Owner-Only Staff Attendance & Payroll Ledger + Admission Enquiries Tracker
-- Safe & idempotent: creates staff_compensation_profiles, staff_attendance_records,
-- staff_payroll_records, and enquiries with strict tenant RLS isolation.

CREATE TABLE IF NOT EXISTS staff_compensation_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL,
    salary_type TEXT NOT NULL DEFAULT 'fixed_monthly'
        CHECK (salary_type IN ('fixed_monthly', 'per_class')),
    monthly_salary NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0),
    per_class_rate NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (per_class_rate >= 0),
    free_paid_leaves_per_month INTEGER NOT NULL DEFAULT 0
        CHECK (free_paid_leaves_per_month >= 0 AND free_paid_leaves_per_month <= 31),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, staff_id)
);

CREATE INDEX IF NOT EXISTS idx_staff_comp_profiles_inst
    ON staff_compensation_profiles (institute_id, staff_id);

ALTER TABLE staff_compensation_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_compensation_profiles FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_comp_profiles_tenant_policy ON staff_compensation_profiles;
CREATE POLICY staff_comp_profiles_tenant_policy
    ON staff_compensation_profiles
    FOR ALL
    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid);


CREATE TABLE IF NOT EXISTS staff_attendance_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL,
    attendance_date DATE NOT NULL,
    status TEXT NOT NULL
        CHECK (status IN ('present', 'absent', 'half_day', 'paid_leave')),
    classes_taken INTEGER NOT NULL DEFAULT 1 CHECK (classes_taken >= 0 AND classes_taken <= 20),
    notes TEXT NOT NULL DEFAULT '',
    marked_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, staff_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_inst_date
    ON staff_attendance_records (institute_id, attendance_date DESC, staff_id);

ALTER TABLE staff_attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_attendance_records FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_attendance_tenant_policy ON staff_attendance_records;
CREATE POLICY staff_attendance_tenant_policy
    ON staff_attendance_records
    FOR ALL
    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid);


CREATE TABLE IF NOT EXISTS staff_payroll_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL,
    payroll_month TEXT NOT NULL CHECK (payroll_month ~ '^[0-9]{4}-[0-9]{2}$'),
    advance_paid NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
    paid_date DATE,
    payment_mode TEXT NOT NULL DEFAULT ''
        CHECK (payment_mode IN ('', 'cash', 'upi', 'bank_transfer', 'cheque')),
    notes TEXT NOT NULL DEFAULT '',
    paid_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institute_id, staff_id, payroll_month)
);

CREATE INDEX IF NOT EXISTS idx_staff_payroll_inst_month
    ON staff_payroll_records (institute_id, payroll_month, staff_id);

ALTER TABLE staff_payroll_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_payroll_records FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_payroll_tenant_policy ON staff_payroll_records;
CREATE POLICY staff_payroll_tenant_policy
    ON staff_payroll_records
    FOR ALL
    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid);


CREATE TABLE IF NOT EXISTS enquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
    student_name TEXT NOT NULL CHECK (char_length(btrim(student_name)) BETWEEN 2 AND 120),
    parent_phone TEXT NOT NULL DEFAULT '',
    interested_batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
    follow_up_date DATE,
    status TEXT NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'demo_scheduled', 'converted', 'closed')),
    notes TEXT NOT NULL DEFAULT '',
    created_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enquiries_inst_status
    ON enquiries (institute_id, status, follow_up_date);

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE enquiries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enquiries_tenant_policy ON enquiries;
CREATE POLICY enquiries_tenant_policy
    ON enquiries
    FOR ALL
    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid);
