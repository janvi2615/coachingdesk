-- Part 4 (Fees & UPI Persistence Fix):
-- Store permanent custom UPI QR URL directly on `institutes.upi_qr_url` (and keep
-- `institute_fee_settings.upi_qr_image_url` synced), plus allow institute owners to update
-- `institutes` under RLS.

ALTER TABLE institutes
    ADD COLUMN IF NOT EXISTS upi_qr_url TEXT NOT NULL DEFAULT '';

-- Backfill `institutes.upi_qr_url` from any existing `institute_fee_settings.upi_qr_image_url`.
UPDATE institutes AS i
SET upi_qr_url = s.upi_qr_image_url
FROM institute_fee_settings AS s
WHERE s.institute_id = i.id
  AND i.upi_qr_url = ''
  AND s.upi_qr_image_url <> '';

-- Allow owner/admin tenant context to update their institute row (e.g. upi_qr_url).
DROP POLICY IF EXISTS institutes_update_owner_policy ON institutes;
CREATE POLICY institutes_update_owner_policy
    ON institutes
    FOR UPDATE
    USING (
        id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    )
    WITH CHECK (
        id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
    );
