"""Async database engine, session factory, and Postgres RLS transaction context."""

import logging
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from coachingdesk.core.config import Settings

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class DatabaseManager:
    """Holds the SQLAlchemy async engine and session maker for the app lifecycle."""

    engine: AsyncEngine
    session_factory: async_sessionmaker[AsyncSession]

    async def dispose(self) -> None:
        await self.engine.dispose()


async def ensure_runtime_schema_updates(db_manager: DatabaseManager) -> None:
    """Idempotently ensure schema columns, constraints, and RLS policies exist.

    Every SQL statement is executed individually because asyncpg rejects multi-command
    prepared statements.
    """
    async with db_manager.session_factory() as session:
        async with session.begin():
            statements = [
                # Part 1: Student 4-digit login_pin
                "ALTER TABLE students ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT ''",
                (
                    "UPDATE students "
                    "SET login_pin = LPAD(((floor(random() * 9000) + 1000)::int)::text, 4, '0') "
                    "WHERE login_pin = '' OR login_pin !~ '^[0-9]{4}$'"
                ),
                # Part 2: Custom UPI QR image & student payment proof columns
                (
                    "ALTER TABLE institute_fee_settings "
                    "ADD COLUMN IF NOT EXISTS upi_qr_image_url TEXT NOT NULL DEFAULT ''"
                ),
                (
                    "ALTER TABLE student_fees "
                    "ADD COLUMN IF NOT EXISTS utr_number TEXT NOT NULL DEFAULT '', "
                    "ADD COLUMN IF NOT EXISTS payment_proof_url TEXT NOT NULL DEFAULT '', "
                    "ADD COLUMN IF NOT EXISTS proof_submitted_at TIMESTAMPTZ"
                ),
                """
                DO $$
                DECLARE
                    constraint_row RECORD;
                BEGIN
                    FOR constraint_row IN
                        SELECT conname
                        FROM pg_constraint
                        WHERE conrelid = 'student_fees'::regclass
                          AND contype = 'c'
                          AND pg_get_constraintdef(oid) ILIKE '%status%'
                    LOOP
                        EXECUTE format(
                            'ALTER TABLE student_fees DROP CONSTRAINT %I',
                            constraint_row.conname
                        );
                    END LOOP;

                    ALTER TABLE student_fees
                        ADD CONSTRAINT student_fees_status_check
                        CHECK (status IN ('pending', 'verification_pending', 'paid'));
                END $$
                """,
                "DROP POLICY IF EXISTS student_fees_tenant_policy ON student_fees",
                """
                CREATE POLICY student_fees_tenant_policy
                    ON student_fees
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR id = NULLIF(
                            current_setting('app.public_fee_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = student_fees.student_id
                              AND (
                                  s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR s.phone_e164 = NULLIF(
                                      current_setting('app.user_phone', TRUE), ''
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR id = NULLIF(
                            current_setting('app.public_fee_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = student_fees.student_id
                              AND (
                                  s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR s.phone_e164 = NULLIF(
                                      current_setting('app.user_phone', TRUE), ''
                                  )
                              )
                        )
                    )
                """,
                (
                    "DROP POLICY IF EXISTS institute_fee_settings_tenant_policy "
                    "ON institute_fee_settings"
                ),
                """
                CREATE POLICY institute_fee_settings_tenant_policy
                    ON institute_fee_settings
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.institute_id = institute_fee_settings.institute_id
                              AND (
                                  s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR s.phone_e164 = NULLIF(
                                      current_setting('app.user_phone', TRUE), ''
                                  )
                              )
                        )
                        OR EXISTS (
                            SELECT 1
                            FROM student_fees AS sf
                            WHERE sf.institute_id = institute_fee_settings.institute_id
                              AND sf.id = NULLIF(
                                  current_setting('app.public_fee_id', TRUE), ''
                              )::uuid
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS institutes_public_fee_select_policy ON institutes",
                """
                CREATE POLICY institutes_public_fee_select_policy
                    ON institutes
                    FOR SELECT
                    USING (
                        EXISTS (
                            SELECT 1
                            FROM student_fees AS sf
                            WHERE sf.institute_id = institutes.id
                              AND sf.id = NULLIF(
                                  current_setting('app.public_fee_id', TRUE), ''
                              )::uuid
                        )
                    )
                """,
                "DROP POLICY IF EXISTS students_public_fee_select_policy ON students",
                """
                CREATE POLICY students_public_fee_select_policy
                    ON students
                    FOR SELECT
                    USING (
                        EXISTS (
                            SELECT 1
                            FROM student_fees AS sf
                            WHERE sf.student_id = students.id
                              AND sf.id = NULLIF(
                                  current_setting('app.public_fee_id', TRUE), ''
                              )::uuid
                        )
                    )
                """,
                """
                DO $$
                BEGIN
                    IF EXISTS (
                        SELECT 1
                        FROM information_schema.tables
                        WHERE table_schema = 'storage' AND table_name = 'buckets'
                    ) THEN
                        INSERT INTO storage.buckets (
                            id, name, public, file_size_limit, allowed_mime_types
                        )
                        VALUES (
                            'coachingdesk-assets',
                            'coachingdesk-assets',
                            TRUE,
                            10485760,
                            ARRAY[
                                'image/png',
                                'image/jpeg',
                                'image/webp',
                                'image/gif',
                                'application/pdf'
                            ]
                        )
                        ON CONFLICT (id) DO UPDATE
                            SET public = TRUE,
                                file_size_limit = 10485760,
                                allowed_mime_types = ARRAY[
                                    'image/png',
                                    'image/jpeg',
                                    'image/webp',
                                    'image/gif',
                                    'application/pdf'
                                ];
                    END IF;

                    IF EXISTS (
                        SELECT 1
                        FROM information_schema.tables
                        WHERE table_schema = 'storage' AND table_name = 'objects'
                    ) THEN
                        DROP POLICY IF EXISTS coachingdesk_assets_public_read
                            ON storage.objects;
                        CREATE POLICY coachingdesk_assets_public_read
                            ON storage.objects
                            FOR SELECT
                            USING (bucket_id = 'coachingdesk-assets');

                        DROP POLICY IF EXISTS coachingdesk_assets_insert ON storage.objects;
                        CREATE POLICY coachingdesk_assets_insert
                            ON storage.objects
                            FOR INSERT
                            WITH CHECK (bucket_id = 'coachingdesk-assets');

                        DROP POLICY IF EXISTS coachingdesk_assets_update ON storage.objects;
                        CREATE POLICY coachingdesk_assets_update
                            ON storage.objects
                            FOR UPDATE
                            USING (bucket_id = 'coachingdesk-assets');
                    END IF;
                END $$
                """,
                # Part 3: Batch monthly_fee, staff_invites assigned_batch_ids, policies
                "ALTER TABLE batches ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2)",
                (
                    "ALTER TABLE staff_invites "
                    "ADD COLUMN IF NOT EXISTS assigned_batch_ids JSONB NOT NULL DEFAULT '[]'::jsonb"
                ),
                (
                    "DROP POLICY IF EXISTS institute_memberships_update_policy "
                    "ON institute_memberships"
                ),
                """
                CREATE POLICY institute_memberships_update_policy
                    ON institute_memberships
                    FOR UPDATE
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR user_id = NULLIF(
                            current_setting('app.user_id', TRUE), ''
                        )::uuid
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR user_id = NULLIF(
                            current_setting('app.user_id', TRUE), ''
                        )::uuid
                    )
                """,
                (
                    "DROP POLICY IF EXISTS institute_memberships_delete_policy "
                    "ON institute_memberships"
                ),
                """
                CREATE POLICY institute_memberships_delete_policy
                    ON institute_memberships
                    FOR DELETE
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS staff_invites_public_context_policy ON staff_invites",
                """
                CREATE POLICY staff_invites_public_context_policy
                    ON staff_invites
                    FOR SELECT
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.public_invite_institute_id', TRUE), ''
                        )::uuid
                        AND lower(email) = lower(
                            NULLIF(current_setting('app.user_email', TRUE), '')
                        )
                    )
                """,
                "DROP POLICY IF EXISTS institutes_public_invite_select_policy ON institutes",
                """
                CREATE POLICY institutes_public_invite_select_policy
                    ON institutes
                    FOR SELECT
                    USING (
                        id = NULLIF(
                            current_setting('app.public_invite_institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                # Part 4: Institutes upi_qr_url persistence & owner update policy
                (
                    "ALTER TABLE institutes "
                    "ADD COLUMN IF NOT EXISTS upi_qr_url TEXT NOT NULL DEFAULT ''"
                ),
                (
                    "UPDATE institutes AS i "
                    "SET upi_qr_url = s.upi_qr_image_url "
                    "FROM institute_fee_settings AS s "
                    "WHERE s.institute_id = i.id "
                    "AND i.upi_qr_url = '' "
                    "AND s.upi_qr_image_url <> ''"
                ),
                "DROP POLICY IF EXISTS institutes_update_owner_policy ON institutes",
                """
                CREATE POLICY institutes_update_owner_policy
                    ON institutes
                    FOR UPDATE
                    USING (
                        id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                    WITH CHECK (
                        id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                # Part 5: Staff 4-digit login_pin & phone_e164 for direct PIN login
                (
                    "ALTER TABLE staff_invites "
                    "ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT ''"
                ),
                (
                    "UPDATE staff_invites "
                    "SET login_pin = LPAD(((floor(random() * 9000) + 1000)::int)::text, 4, '0') "
                    "WHERE login_pin = '' OR login_pin !~ '^[0-9]{4}$'"
                ),
                (
                    "ALTER TABLE institute_memberships "
                    "ADD COLUMN IF NOT EXISTS phone_e164 TEXT NOT NULL DEFAULT '', "
                    "ADD COLUMN IF NOT EXISTS login_pin TEXT NOT NULL DEFAULT ''"
                ),
                "DROP POLICY IF EXISTS staff_invites_tenant_policy ON staff_invites",
                """
                CREATE POLICY staff_invites_tenant_policy
                    ON staff_invites
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR lower(email) = lower(
                            NULLIF(current_setting('app.user_email', TRUE), '')
                        )
                        OR (
                            phone_e164 <> ''
                            AND phone_e164 = NULLIF(
                                current_setting('app.user_phone', TRUE), ''
                            )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR (
                            phone_e164 <> ''
                            AND phone_e164 = NULLIF(
                                current_setting('app.user_phone', TRUE), ''
                            )
                        )
                    )
                """,
                (
                    "DROP POLICY IF EXISTS institute_memberships_select_policy "
                    "ON institute_memberships"
                ),
                """
                CREATE POLICY institute_memberships_select_policy
                    ON institute_memberships
                    FOR SELECT
                    USING (
                        (
                            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                            AND (
                                user_id = NULLIF(
                                    current_setting('app.user_id', TRUE), ''
                                )::uuid
                                OR (
                                    phone_e164 <> ''
                                    AND phone_e164 = NULLIF(
                                        current_setting('app.user_phone', TRUE), ''
                                    )
                                )
                            )
                        )
                        OR (
                            institute_id = NULLIF(
                                current_setting('app.institute_id', TRUE), ''
                            )::uuid
                        )
                    )
                """,
                (
                    "DROP POLICY IF EXISTS institute_memberships_insert_policy "
                    "ON institute_memberships"
                ),
                """
                CREATE POLICY institute_memberships_insert_policy
                    ON institute_memberships
                    FOR INSERT
                    WITH CHECK (
                        user_id = NULLIF(
                            current_setting('app.user_id', TRUE), ''
                        )::uuid
                        OR institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR (
                            phone_e164 <> ''
                            AND phone_e164 = NULLIF(
                                current_setting('app.user_phone', TRUE), ''
                            )
                        )
                    )
                """,
                # Part 6: Strict Multi-Tenant RLS Isolation & Student Course Field
                (
                    "ALTER TABLE students "
                    "ADD COLUMN IF NOT EXISTS course TEXT NOT NULL DEFAULT ''"
                ),
                "DROP POLICY IF EXISTS students_tenant_policy ON students",
                """
                CREATE POLICY students_tenant_policy
                    ON students
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR (
                            (
                                NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                OR institute_id = NULLIF(
                                    current_setting('app.institute_id', TRUE), ''
                                )::uuid
                            )
                            AND (
                                id = NULLIF(
                                    current_setting('app.student_id', TRUE), ''
                                )::uuid
                                OR user_id = NULLIF(
                                    current_setting('app.user_id', TRUE), ''
                                )::uuid
                                OR (
                                    NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                    AND phone_e164 <> ''
                                    AND phone_e164 = NULLIF(
                                        current_setting('app.user_phone', TRUE), ''
                                    )
                                )
                            )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS batches_tenant_policy ON batches",
                """
                CREATE POLICY batches_tenant_policy
                    ON batches
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM batch_enrollments AS be
                            JOIN students AS s ON s.id = be.student_id
                            WHERE be.batch_id = batches.id
                              AND be.institute_id = batches.institute_id
                              AND s.institute_id = batches.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS batch_enrollments_tenant_policy ON batch_enrollments",
                """
                CREATE POLICY batch_enrollments_tenant_policy
                    ON batch_enrollments
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = batch_enrollments.student_id
                              AND s.institute_id = batch_enrollments.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS attendance_records_tenant_policy ON attendance_records",
                """
                CREATE POLICY attendance_records_tenant_policy
                    ON attendance_records
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = attendance_records.student_id
                              AND s.institute_id = attendance_records.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS tests_tenant_policy ON tests",
                """
                CREATE POLICY tests_tenant_policy
                    ON tests
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM batch_enrollments AS be
                            JOIN students AS s ON s.id = be.student_id
                            WHERE be.batch_id = tests.batch_id
                              AND be.institute_id = tests.institute_id
                              AND s.institute_id = tests.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS test_marks_tenant_policy ON test_marks",
                """
                CREATE POLICY test_marks_tenant_policy
                    ON test_marks
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = test_marks.student_id
                              AND s.institute_id = test_marks.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS study_materials_tenant_policy ON study_materials",
                """
                CREATE POLICY study_materials_tenant_policy
                    ON study_materials
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM batch_enrollments AS be
                            JOIN students AS s ON s.id = be.student_id
                            WHERE (
                                (
                                    be.batch_id = study_materials.batch_id
                                    AND be.institute_id = study_materials.institute_id
                                )
                                OR study_materials.batch_id IS NULL
                            )
                              AND s.institute_id = study_materials.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS ai_practice_papers_tenant_policy ON ai_practice_papers",
                """
                CREATE POLICY ai_practice_papers_tenant_policy
                    ON ai_practice_papers
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM batch_enrollments AS be
                            JOIN students AS s ON s.id = be.student_id
                            WHERE (
                                (
                                    be.batch_id = ai_practice_papers.batch_id
                                    AND be.institute_id = ai_practice_papers.institute_id
                                )
                                OR ai_practice_papers.batch_id IS NULL
                            )
                              AND s.institute_id = ai_practice_papers.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS student_fees_tenant_policy ON student_fees",
                """
                CREATE POLICY student_fees_tenant_policy
                    ON student_fees
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR id = NULLIF(
                            current_setting('app.public_fee_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = student_fees.student_id
                              AND s.institute_id = student_fees.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR id = NULLIF(
                            current_setting('app.public_fee_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.id = student_fees.student_id
                              AND s.institute_id = student_fees.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                    )
                """,
                (
                    "DROP POLICY IF EXISTS institute_fee_settings_tenant_policy "
                    "ON institute_fee_settings"
                ),
                """
                CREATE POLICY institute_fee_settings_tenant_policy
                    ON institute_fee_settings
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.institute_id = institute_fee_settings.institute_id
                              AND s.is_active = TRUE
                              AND (
                                  NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                  OR s.institute_id = NULLIF(
                                      current_setting('app.institute_id', TRUE), ''
                                  )::uuid
                              )
                              AND (
                                  s.id = NULLIF(
                                      current_setting('app.student_id', TRUE), ''
                                  )::uuid
                                  OR s.user_id = NULLIF(
                                      current_setting('app.user_id', TRUE), ''
                                  )::uuid
                                  OR (
                                      NULLIF(current_setting('app.student_id', TRUE), '') IS NULL
                                      AND s.phone_e164 <> ''
                                      AND s.phone_e164 = NULLIF(
                                          current_setting('app.user_phone', TRUE), ''
                                      )
                                  )
                              )
                        )
                        OR EXISTS (
                            SELECT 1
                            FROM student_fees AS sf
                            WHERE sf.institute_id = institute_fee_settings.institute_id
                              AND sf.id = NULLIF(
                                  current_setting('app.public_fee_id', TRUE), ''
                              )::uuid
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                "DROP POLICY IF EXISTS institutes_select_policy ON institutes",
                """
                CREATE POLICY institutes_select_policy
                    ON institutes
                    FOR SELECT
                    USING (
                        id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
                        OR (
                            NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                            AND (
                                EXISTS (
                                    SELECT 1
                                    FROM institute_memberships AS m
                                    WHERE m.institute_id = institutes.id
                                      AND m.user_id = NULLIF(
                                          current_setting('app.user_id', TRUE), ''
                                      )::uuid
                                      AND m.is_active = TRUE
                                )
                                OR EXISTS (
                                    SELECT 1
                                    FROM students AS s
                                    WHERE s.institute_id = institutes.id
                                      AND s.is_active = TRUE
                                      AND (
                                          s.id = NULLIF(
                                              current_setting('app.student_id', TRUE), ''
                                          )::uuid
                                          OR s.user_id = NULLIF(
                                              current_setting('app.user_id', TRUE), ''
                                          )::uuid
                                          OR (
                                              s.phone_e164 <> ''
                                              AND s.phone_e164 = NULLIF(
                                                  current_setting('app.user_phone', TRUE), ''
                                              )
                                          )
                                      )
                                )
                            )
                        )
                    )
                """,
                # Part 7: SECURITY DEFINER PIN Login RPCs & 10-digit phone normalization
                """
                UPDATE institute_memberships AS m
                SET phone_e164 = CASE
                        WHEN m.phone_e164 = '' THEN i.phone_e164
                        ELSE m.phone_e164
                    END,
                    login_pin = CASE
                        WHEN m.login_pin = '' THEN i.login_pin
                        ELSE m.login_pin
                    END
                FROM staff_invites AS i
                WHERE m.institute_id = i.institute_id
                  AND lower(m.email) = lower(i.email)
                  AND (m.phone_e164 = '' OR m.login_pin = '')
                """,
                "DROP FUNCTION IF EXISTS verify_student_pin_login(TEXT, TEXT)",
                """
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
                    v_digits := regexp_replace(COALESCE(p_phone, ''), '\\D', '', 'g');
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
                              length(
                                  regexp_replace(COALESCE(s.phone_e164, ''), '\\D', '', 'g')
                              ) >= 10
                              AND right(
                                  regexp_replace(COALESCE(s.phone_e164, ''), '\\D', '', 'g'),
                                  10
                              ) = v_last10
                          )
                          OR (
                              length(
                                  regexp_replace(
                                      COALESCE(s.parent_phone_e164, ''), '\\D', '', 'g'
                                  )
                              ) >= 10
                              AND right(
                                  regexp_replace(
                                      COALESCE(s.parent_phone_e164, ''), '\\D', '', 'g'
                                  ),
                                  10
                              ) = v_last10
                          )
                      )
                    ORDER BY
                        CASE
                            WHEN length(
                                regexp_replace(COALESCE(s.phone_e164, ''), '\\D', '', 'g')
                            ) >= 10
                             AND right(
                                 regexp_replace(COALESCE(s.phone_e164, ''), '\\D', '', 'g'),
                                 10
                             ) = v_last10
                            THEN 0
                            ELSE 1
                        END,
                        s.created_at ASC
                    LIMIT 1;
                END;
                $$
                """,
                "DROP FUNCTION IF EXISTS verify_staff_pin_login(TEXT, TEXT)",
                """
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
                    v_digits := regexp_replace(COALESCE(p_phone, ''), '\\D', '', 'g');
                    v_pin := btrim(COALESCE(p_pin, ''));

                    IF length(v_digits) < 10 OR v_pin !~ '^[0-9]{4}$' THEN
                        RETURN;
                    END IF;

                    v_last10 := right(v_digits, 10);

                    SELECT
                        m.user_id,
                        COALESCE(
                            NULLIF(btrim(m.display_name), ''),
                            initcap(replace(split_part(m.email, '@', 1), '.', ' ')),
                            'Teacher'
                        ) AS resolved_name,
                        m.email,
                        CASE
                            WHEN m.phone_e164 <> '' THEN m.phone_e164
                            ELSE '+91' || v_last10
                        END AS resolved_phone,
                        m.institute_id,
                        m.role
                    INTO v_member
                    FROM institute_memberships AS m
                    WHERE m.is_active = TRUE
                      AND m.login_pin = v_pin
                      AND length(regexp_replace(COALESCE(m.phone_e164, ''), '\\D', '', 'g')) >= 10
                      AND right(
                          regexp_replace(COALESCE(m.phone_e164, ''), '\\D', '', 'g'),
                          10
                      ) = v_last10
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

                    SELECT *
                    INTO v_primary_invite
                    FROM staff_invites AS i
                    WHERE i.login_pin = v_pin
                      AND length(regexp_replace(COALESCE(i.phone_e164, ''), '\\D', '', 'g')) >= 10
                      AND right(
                          regexp_replace(COALESCE(i.phone_e164, ''), '\\D', '', 'g'),
                          10
                      ) = v_last10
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
                        NULLIF(
                            initcap(replace(split_part(v_primary_invite.email, '@', 1), '.', ' ')),
                            ''
                        ),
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
                          AND length(
                              regexp_replace(COALESCE(i.phone_e164, ''), '\\D', '', 'g')
                          ) >= 10
                          AND right(
                              regexp_replace(COALESCE(i.phone_e164, ''), '\\D', '', 'g'),
                              10
                          ) = v_last10
                        ORDER BY i.created_at ASC
                    LOOP
                        SELECT *
                        INTO v_existing_member
                        FROM institute_memberships AS m
                        WHERE m.institute_id = v_inv.institute_id
                          AND (
                              m.user_id = v_resolved_user_id
                              OR lower(m.email) = lower(v_inv.email)
                          )
                        LIMIT 1;

                        IF FOUND THEN
                            v_resolved_user_id := v_existing_member.user_id;
                            UPDATE institute_memberships
                            SET is_active = TRUE,
                                role = v_inv.role,
                                phone_e164 = v_resolved_phone,
                                login_pin = v_inv.login_pin,
                                display_name = CASE
                                    WHEN v_resolved_name <> '' THEN v_resolved_name
                                    ELSE display_name
                                END,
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

                        IF v_inv.assigned_batch_ids IS NOT NULL
                           AND jsonb_typeof(v_inv.assigned_batch_ids) = 'array' THEN
                            FOR v_batch_id_text IN
                                SELECT jsonb_array_elements_text(v_inv.assigned_batch_ids)
                            LOOP
                                IF v_batch_id_text ~* (
                                    '^[0-9a-f]{8}-[0-9a-f]{4}-'
                                    || '[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                ) THEN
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
                $$
                """,
                "REVOKE ALL ON FUNCTION verify_student_pin_login(TEXT, TEXT) FROM PUBLIC",
                "REVOKE ALL ON FUNCTION verify_staff_pin_login(TEXT, TEXT) FROM PUBLIC",
                """
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                        GRANT EXECUTE ON FUNCTION verify_student_pin_login(TEXT, TEXT) TO anon;
                        GRANT EXECUTE ON FUNCTION verify_staff_pin_login(TEXT, TEXT) TO anon;
                    END IF;
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                        GRANT EXECUTE ON FUNCTION verify_student_pin_login(TEXT, TEXT)
                            TO authenticated;
                        GRANT EXECUTE ON FUNCTION verify_staff_pin_login(TEXT, TEXT)
                            TO authenticated;
                    END IF;
                END $$
                """,
                # Batch 1: Institute address & automated monthly fee generator settings
                "ALTER TABLE institutes ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT ''",
                (
                    "ALTER TABLE institute_fee_settings "
                    "ADD COLUMN IF NOT EXISTS auto_generate_monthly_fees "
                    "BOOLEAN NOT NULL DEFAULT FALSE"
                ),
                (
                    "ALTER TABLE institute_fee_settings "
                    "ADD COLUMN IF NOT EXISTS fee_due_day INTEGER NOT NULL DEFAULT 10"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_student_fees_inst_month "
                    "ON student_fees (institute_id, student_id, billing_month)"
                ),
                # Batch 2: Test subject & Coaching Notice Board
                "ALTER TABLE tests ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT ''",
                """
                CREATE TABLE IF NOT EXISTS notices (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    priority TEXT NOT NULL DEFAULT 'general',
                    is_active BOOLEAN NOT NULL DEFAULT TRUE,
                    created_by_user_id UUID,
                    created_by_name TEXT NOT NULL DEFAULT '',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )
                """,
                (
                    "ALTER TABLE notices ADD COLUMN IF NOT EXISTS "
                    "is_active BOOLEAN NOT NULL DEFAULT TRUE"
                ),
                "ALTER TABLE notices ADD COLUMN IF NOT EXISTS created_by_user_id UUID",
                (
                    "ALTER TABLE notices ADD COLUMN IF NOT EXISTS "
                    "created_by_name TEXT NOT NULL DEFAULT ''"
                ),
                (
                    "ALTER TABLE notices ADD COLUMN IF NOT EXISTS "
                    "updated_at TIMESTAMPTZ NOT NULL DEFAULT now()"
                ),
                """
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
                END $$
                """,
                "DROP TRIGGER IF EXISTS trg_notices_updated_at ON notices",
                """
                CREATE TRIGGER trg_notices_updated_at
                    BEFORE UPDATE ON notices
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at()
                """,
                (
                    "CREATE INDEX IF NOT EXISTS idx_notices_institute_active "
                    "ON notices (institute_id, is_active, created_at DESC)"
                ),
                "ALTER TABLE notices ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE notices FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS notices_tenant_policy ON notices",
                """
                CREATE POLICY notices_tenant_policy
                    ON notices
                    FOR ALL
                    USING (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                        OR (
                            is_active = TRUE
                            AND (
                                NULLIF(current_setting('app.institute_id', TRUE), '') IS NULL
                                OR institute_id = NULLIF(
                                    current_setting('app.institute_id', TRUE), ''
                                )::uuid
                            )
                            AND EXISTS (
                                SELECT 1
                                FROM students AS s
                                WHERE s.institute_id = notices.institute_id
                                  AND s.is_active = TRUE
                                  AND (
                                      s.id = NULLIF(
                                          current_setting('app.student_id', TRUE), ''
                                      )::uuid
                                      OR s.user_id = NULLIF(
                                          current_setting('app.user_id', TRUE), ''
                                      )::uuid
                                      OR (
                                          NULLIF(
                                              current_setting('app.student_id', TRUE), ''
                                          ) IS NULL
                                          AND s.phone_e164 <> ''
                                          AND s.phone_e164 = NULLIF(
                                              current_setting('app.user_phone', TRUE), ''
                                          )
                                      )
                                  )
                                  AND (
                                      notices.batch_id IS NULL
                                      OR EXISTS (
                                          SELECT 1
                                          FROM batch_enrollments AS be
                                          WHERE be.student_id = s.id
                                            AND be.batch_id = notices.batch_id
                                            AND be.institute_id = notices.institute_id
                                      )
                                  )
                            )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(
                            current_setting('app.institute_id', TRUE), ''
                        )::uuid
                    )
                """,
                # Performance Indexes for frequent tab switches & lookups
                (
                    "CREATE INDEX IF NOT EXISTS idx_batch_enrollments_inst_batch "
                    "ON batch_enrollments (institute_id, batch_id)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_batch_enrollments_student "
                    "ON batch_enrollments (student_id)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_attendance_records_inst_batch_date "
                    "ON attendance_records (institute_id, batch_id, attendance_date)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_student_fees_inst_status "
                    "ON student_fees (institute_id, status)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_notices_inst_created "
                    "ON notices (institute_id, created_at DESC)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_study_materials_inst_batch "
                    "ON study_materials (institute_id, batch_id)"
                ),
                (
                    "CREATE INDEX IF NOT EXISTS idx_tests_inst_batch "
                    "ON tests (institute_id, batch_id)"
                ),
                # Step 4: Student monthly_fee override, previous session dues, academic history
                "ALTER TABLE students ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2)",
                (
                    "ALTER TABLE student_fees "
                    "ADD COLUMN IF NOT EXISTS is_previous_session_due BOOLEAN NOT NULL DEFAULT FALSE, "
                    "ADD COLUMN IF NOT EXISTS session_label TEXT NOT NULL DEFAULT ''"
                ),
                """
                CREATE TABLE IF NOT EXISTS academic_session_archives (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    batch_id UUID,
                    session_label TEXT NOT NULL CHECK (char_length(btrim(session_label)) BETWEEN 1 AND 120),
                    old_batch_name TEXT NOT NULL DEFAULT '',
                    new_batch_name TEXT NOT NULL DEFAULT '',
                    archived_by_user_id UUID,
                    archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    summary_json JSONB NOT NULL DEFAULT '{}'::jsonb
                )
                """,
                (
                    "CREATE INDEX IF NOT EXISTS idx_academic_session_archives_inst "
                    "ON academic_session_archives (institute_id, archived_at DESC)"
                ),
                "ALTER TABLE academic_session_archives ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE academic_session_archives FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS academic_session_archives_tenant_policy ON academic_session_archives",
                """
                CREATE POLICY academic_session_archives_tenant_policy
                    ON academic_session_archives
                    FOR ALL
                    USING (
                        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
                        OR EXISTS (
                            SELECT 1
                            FROM students AS s
                            WHERE s.institute_id = academic_session_archives.institute_id
                              AND (
                                  s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                                  OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                              )
                        )
                    )
                    WITH CHECK (
                        institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
                    )
                """,
                # Step 3: AI Paper Exam Mode, Answer Key Release, and Scheduled Time-Lock
                (
                    "ALTER TABLE ai_practice_papers "
                    "ADD COLUMN IF NOT EXISTS paper_mode TEXT NOT NULL DEFAULT 'practice', "
                    "ADD COLUMN IF NOT EXISTS answer_key_released BOOLEAN NOT NULL DEFAULT FALSE, "
                    "ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ, "
                    "ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ"
                ),
                """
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
                END $$
                """,
                # Production billing: allow pending_verification & rejected statuses
                """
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
                END $$
                """,
                # Owner-only Staff Compensation, Attendance, Payroll & Admission Enquiries
                """
                CREATE TABLE IF NOT EXISTS staff_compensation_profiles (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    staff_id UUID NOT NULL,
                    salary_type TEXT NOT NULL DEFAULT 'fixed_monthly',
                    monthly_salary NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
                    per_class_rate NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
                    free_paid_leaves_per_month INTEGER NOT NULL DEFAULT 0,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    CONSTRAINT staff_comp_salary_type_check CHECK (salary_type IN ('fixed_monthly', 'per_class')),
                    CONSTRAINT uq_staff_comp_inst_staff UNIQUE (institute_id, staff_id)
                )
                """,
                "DROP TRIGGER IF EXISTS trg_staff_comp_updated_at ON staff_compensation_profiles",
                """
                CREATE TRIGGER trg_staff_comp_updated_at
                    BEFORE UPDATE ON staff_compensation_profiles
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at()
                """,
                "ALTER TABLE staff_compensation_profiles ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE staff_compensation_profiles FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS staff_comp_tenant_policy ON staff_compensation_profiles",
                """
                CREATE POLICY staff_comp_tenant_policy
                    ON staff_compensation_profiles
                    FOR ALL
                    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                """,
                """
                CREATE TABLE IF NOT EXISTS staff_attendance_records (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    staff_id UUID NOT NULL,
                    attendance_date DATE NOT NULL,
                    status TEXT NOT NULL,
                    classes_taken INTEGER NOT NULL DEFAULT 1,
                    notes TEXT NOT NULL DEFAULT '',
                    marked_by_user_id UUID,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    CONSTRAINT staff_att_status_check CHECK (status IN ('present', 'absent', 'half_day', 'paid_leave')),
                    CONSTRAINT uq_staff_att_inst_staff_date UNIQUE (institute_id, staff_id, attendance_date)
                )
                """,
                (
                    "CREATE INDEX IF NOT EXISTS idx_staff_attendance_inst_date "
                    "ON staff_attendance_records (institute_id, attendance_date)"
                ),
                "DROP TRIGGER IF EXISTS trg_staff_att_updated_at ON staff_attendance_records",
                """
                CREATE TRIGGER trg_staff_att_updated_at
                    BEFORE UPDATE ON staff_attendance_records
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at()
                """,
                "ALTER TABLE staff_attendance_records ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE staff_attendance_records FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS staff_att_tenant_policy ON staff_attendance_records",
                """
                CREATE POLICY staff_att_tenant_policy
                    ON staff_attendance_records
                    FOR ALL
                    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                """,
                """
                CREATE TABLE IF NOT EXISTS staff_payroll_records (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    staff_id UUID NOT NULL,
                    payroll_month VARCHAR(7) NOT NULL,
                    advance_paid NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
                    status TEXT NOT NULL DEFAULT 'pending',
                    paid_date DATE,
                    payment_mode TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    paid_by_user_id UUID,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    CONSTRAINT staff_payroll_status_check CHECK (status IN ('pending', 'paid')),
                    CONSTRAINT uq_staff_payroll_inst_staff_month UNIQUE (institute_id, staff_id, payroll_month)
                )
                """,
                (
                    "CREATE INDEX IF NOT EXISTS idx_staff_payroll_inst_month "
                    "ON staff_payroll_records (institute_id, payroll_month)"
                ),
                "DROP TRIGGER IF EXISTS trg_staff_payroll_updated_at ON staff_payroll_records",
                """
                CREATE TRIGGER trg_staff_payroll_updated_at
                    BEFORE UPDATE ON staff_payroll_records
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at()
                """,
                "ALTER TABLE staff_payroll_records ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE staff_payroll_records FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS staff_payroll_tenant_policy ON staff_payroll_records",
                """
                CREATE POLICY staff_payroll_tenant_policy
                    ON staff_payroll_records
                    FOR ALL
                    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                """,
                """
                CREATE TABLE IF NOT EXISTS enquiries (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
                    student_name VARCHAR(120) NOT NULL,
                    parent_phone VARCHAR(24) NOT NULL DEFAULT '',
                    interested_batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
                    follow_up_date DATE,
                    status TEXT NOT NULL DEFAULT 'new',
                    notes TEXT NOT NULL DEFAULT '',
                    created_by_user_id UUID,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    CONSTRAINT enquiries_status_check CHECK (status IN ('new', 'demo_scheduled', 'converted', 'closed'))
                )
                """,
                (
                    "CREATE INDEX IF NOT EXISTS idx_enquiries_inst_created "
                    "ON enquiries (institute_id, created_at DESC)"
                ),
                "DROP TRIGGER IF EXISTS trg_enquiries_updated_at ON enquiries",
                """
                CREATE TRIGGER trg_enquiries_updated_at
                    BEFORE UPDATE ON enquiries
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at()
                """,
                "ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE enquiries FORCE ROW LEVEL SECURITY",
                "DROP POLICY IF EXISTS enquiries_tenant_policy ON enquiries",
                """
                CREATE POLICY enquiries_tenant_policy
                    ON enquiries
                    FOR ALL
                    USING (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                    WITH CHECK (institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid)
                """,
                # Fee Passbook: Partial payment & discount support
                (
                    "ALTER TABLE student_fees "
                    "ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00, "
                    "ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00"
                ),
                (
                    "UPDATE student_fees "
                    "SET paid_amount = GREATEST(0, amount - discount_amount) "
                    "WHERE status = 'paid' AND paid_amount = 0"
                ),
                """
                DO $$
                DECLARE
                    constraint_row RECORD;
                BEGIN
                    FOR constraint_row IN
                        SELECT conname
                        FROM pg_constraint
                        WHERE conrelid = 'student_fees'::regclass
                          AND contype = 'c'
                          AND pg_get_constraintdef(oid) ILIKE '%status%'
                    LOOP
                        EXECUTE format(
                            'ALTER TABLE student_fees DROP CONSTRAINT %I',
                            constraint_row.conname
                        );
                    END LOOP;

                    ALTER TABLE student_fees
                        ADD CONSTRAINT student_fees_status_check
                        CHECK (status IN ('pending', 'partial', 'verification_pending', 'paid'));
                END $$
                """,
            ]
            for sql in statements:
                await session.execute(text(sql))

    # Web Push Subscriptions table (isolated so DDL issues never block app startup)
    push_statements = [
        """
        CREATE TABLE IF NOT EXISTS push_subscriptions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            institute_id UUID,
            user_id TEXT NOT NULL,
            role TEXT NOT NULL,
            endpoint TEXT NOT NULL UNIQUE,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """,
        (
            "CREATE INDEX IF NOT EXISTS idx_push_subscriptions_inst_role "
            "ON push_subscriptions (institute_id, role)"
        ),
        (
            "CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user "
            "ON push_subscriptions (user_id)"
        ),
    ]
    try:
        async with db_manager.session_factory() as push_session:
            async with push_session.begin():
                for sql in push_statements:
                    await push_session.execute(text(sql))
    except Exception as exc:  # noqa: BLE001
        logger.warning("Could not ensure push_subscriptions runtime schema: %s", exc)

    try:
        async with db_manager.session_factory() as push_alter_session:
            async with push_alter_session.begin():
                await push_alter_session.execute(
                    text("ALTER TABLE push_subscriptions ALTER COLUMN institute_id DROP NOT NULL;")
                )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Could not drop NOT NULL on push_subscriptions.institute_id: %s", exc)

    # PRO SPRINT 2: Enquiries (class_level, demo_date, statuses) & Weekly Batch Timetable
    pro2_statements = [
        "ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS class_level TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS demo_date DATE",
        """
        DO $$
        DECLARE
            constraint_row RECORD;
        BEGIN
            FOR constraint_row IN
                SELECT conname
                FROM pg_constraint
                WHERE conrelid = 'enquiries'::regclass
                  AND contype = 'c'
                  AND pg_get_constraintdef(oid) ILIKE '%status%'
            LOOP
                EXECUTE format(
                    'ALTER TABLE enquiries DROP CONSTRAINT %I',
                    constraint_row.conname
                );
            END LOOP;

            ALTER TABLE enquiries
                ADD CONSTRAINT enquiries_status_check
                CHECK (status IN ('new', 'demo_scheduled', 'follow_up', 'converted', 'lost', 'closed'));
        END $$
        """,
        """
        CREATE TABLE IF NOT EXISTS batch_timetable_slots (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
            batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
            day_of_week VARCHAR(8) NOT NULL,
            start_time VARCHAR(16) NOT NULL,
            end_time VARCHAR(16) NOT NULL,
            subject VARCHAR(80) NOT NULL DEFAULT '',
            teacher_name VARCHAR(120) NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT batch_timetable_day_check CHECK (
                day_of_week IN ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
            )
        )
        """,
        (
            "CREATE INDEX IF NOT EXISTS idx_batch_timetable_inst_batch_day "
            "ON batch_timetable_slots (institute_id, batch_id, day_of_week, start_time)"
        ),
        "DROP TRIGGER IF EXISTS trg_batch_timetable_slots_updated_at ON batch_timetable_slots",
        """
        CREATE TRIGGER trg_batch_timetable_slots_updated_at
            BEFORE UPDATE ON batch_timetable_slots
            FOR EACH ROW
            EXECUTE FUNCTION set_updated_at()
        """,
        "ALTER TABLE batch_timetable_slots ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE batch_timetable_slots FORCE ROW LEVEL SECURITY",
        "DROP POLICY IF EXISTS batch_timetable_slots_tenant_policy ON batch_timetable_slots",
        """
        CREATE POLICY batch_timetable_slots_tenant_policy
            ON batch_timetable_slots
            FOR ALL
            USING (
                institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
                OR EXISTS (
                    SELECT 1
                    FROM batch_enrollments AS be
                    JOIN students AS s ON s.id = be.student_id
                    WHERE be.batch_id = batch_timetable_slots.batch_id
                      AND (
                          s.user_id = NULLIF(current_setting('app.user_id', TRUE), '')::uuid
                          OR s.phone_e164 = NULLIF(current_setting('app.user_phone', TRUE), '')
                      )
                )
            )
            WITH CHECK (
                institute_id = NULLIF(current_setting('app.institute_id', TRUE), '')::uuid
            )
        """,
    ]
    for sql in pro2_statements:
        try:
            async with db_manager.session_factory() as pro2_session:
                async with pro2_session.begin():
                    await pro2_session.execute(text(sql))
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not apply Pro Sprint 2 schema statement: %s", exc)


def create_database_manager(settings: Settings) -> DatabaseManager | None:
    """Create a DatabaseManager when DATABASE_URL is configured."""
    if settings.database_url is None:
        return None
    url = settings.database_url.get_secret_value().strip()
    if not url:
        return None
    connect_args: dict[str, object] = {}
    if url.startswith("postgresql+asyncpg"):
        # Disable prepared statement caches so PgBouncer transaction-mode poolers
        # (such as Supabase port 6543) do not raise DuplicatePreparedStatementError.
        connect_args = {
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
        }
    engine = create_async_engine(url, pool_pre_ping=True, connect_args=connect_args)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    return DatabaseManager(engine=engine, session_factory=session_factory)


async def set_rls_context(
    session: AsyncSession,
    *,
    user_id: UUID,
    institute_id: UUID | None = None,
    student_id: UUID | None = None,
    user_email: str | None = None,
    user_phone: str | None = None,
    public_fee_id: UUID | None = None,
    public_invite_institute_id: UUID | None = None,
    super_admin: bool = False,
) -> None:
    """Bind user, optional institute/student, email, phone, and public IDs to the transaction."""
    # `is_local=true` ensures settings vanish automatically when the transaction ends.
    await session.execute(
        text("SELECT set_config('app.user_id', :user_id, true)"),
        {"user_id": str(user_id)},
    )
    if institute_id is not None:
        await session.execute(
            text("SELECT set_config('app.institute_id', :institute_id, true)"),
            {"institute_id": str(institute_id)},
        )
    if student_id is not None:
        await session.execute(
            text("SELECT set_config('app.student_id', :student_id, true)"),
            {"student_id": str(student_id)},
        )
    if user_email is not None:
        await session.execute(
            text("SELECT set_config('app.user_email', :user_email, true)"),
            {"user_email": user_email.strip().lower()},
        )
    if user_phone is not None:
        await session.execute(
            text("SELECT set_config('app.user_phone', :user_phone, true)"),
            {"user_phone": user_phone.strip()},
        )
    if public_fee_id is not None:
        await session.execute(
            text("SELECT set_config('app.public_fee_id', :public_fee_id, true)"),
            {"public_fee_id": str(public_fee_id)},
        )
    if public_invite_institute_id is not None:
        await session.execute(
            text("SELECT set_config('app.public_invite_institute_id', :inst_id, true)"),
            {"inst_id": str(public_invite_institute_id)},
        )
    if super_admin:
        await session.execute(
            text("SELECT set_config('app.super_admin', 'true', true)"),
        )
