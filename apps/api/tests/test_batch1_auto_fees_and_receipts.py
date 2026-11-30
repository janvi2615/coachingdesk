"""Tests for Batch 1 SaaS upgrades: auto-monthly fees, due day, address, and PDF receipt data."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
import pytest
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.stage4_repo import (
    FeeSettingsRecord,
    MonthlyFeeGenerationResult,
    _generate_receipt_number,
    _to_portal_fee_dict,
    generate_current_month_fees,
)
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _issue_token(user_id: UUID, email: str = "owner@apex.in") -> str:
    payload: dict[str, object] = {
        "sub": str(user_id),
        "aud": "authenticated",
        "iss": f"{TEST_SUPABASE_URL}/auth/v1",
        "email": email,
        "role": "authenticated",
        "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
    }
    return jwt.encode(payload, TEST_SECRET, algorithm="HS256")


class _StubSession:
    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
            scalar_one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def _make_client(
    *,
    role: str = "owner",
    user_id: UUID | None = None,
    institute_id: UUID | None = None,
    monkeypatch=None,  # noqa: ANN001
) -> tuple[TestClient, UUID, UUID]:
    resolved_user = user_id or uuid4()
    resolved_inst = institute_id or uuid4()
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    async def _fake_get_active_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        if institute_id != resolved_inst:
            return None
        return SimpleNamespace(
            institute_id=resolved_inst,
            institute_name="Apex Coaching Classes",
            institute_slug="apex-coaching",
            role=role,
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_get_active_membership)
    app.dependency_overrides[get_db_session] = _override_db
    return TestClient(app), resolved_user, resolved_inst


def test_migration_010_adds_auto_fee_columns_and_index() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "010_batch1_auto_fees_and_institute_address.sql"
    )
    sql = sql_path.read_text(encoding="utf-8").lower()

    assert "alter table institutes" in sql
    assert "add column if not exists address text" in sql
    assert "alter table institute_fee_settings" in sql
    assert "add column if not exists auto_generate_monthly_fees boolean" in sql
    assert "add column if not exists fee_due_day integer" in sql
    assert "idx_student_fees_inst_month" in sql


def test_receipt_number_uses_official_rcp_year_prefix() -> None:
    rcp = _generate_receipt_number(date(2026, 11, 30))
    assert rcp.startswith("RCP-2026-")
    assert len(rcp) == len("RCP-2026-XXXXXX")

    portal_dict = _to_portal_fee_dict(
        fee=SimpleNamespace(
            id=uuid4(),
            institute_id=uuid4(),
            fee_label="November 2026 - Monthly Tuition Fee",
            billing_month="2026-11",
            amount=2500,
            due_date=date(2026, 11, 10),
            status="paid",
            paid_at=datetime(2026, 11, 5, 10, 0, tzinfo=UTC),
            payment_mode="upi",
            receipt_number=rcp,
            utr_number="UTR123456",
            payment_proof_url="",
            proof_submitted_at=None,
            notes="",
        ),
        inst_name="Apex Coaching Classes",
        setting=SimpleNamespace(
            upi_id="apex@upi",
            upi_payee_name="Apex Coaching",
            upi_qr_image_url="",
        ),
        inst_address="Station Road, Jaipur",
        batch_names=["Class 12 Physics"],
    )
    assert portal_dict["institute_address"] == "Station Road, Jaipur"
    assert portal_dict["batch_names"] == ["Class 12 Physics"]
    assert portal_dict["receipt_number"] == rcp


def test_owner_can_save_auto_fee_settings_and_generate_monthly_fees(monkeypatch) -> None:
    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(user_id)

    async def _fake_upsert_fee_settings(
        session,
        *,
        institute_id,
        upi_id,
        upi_payee_name,
        default_monthly_fee,
        upi_qr_image_url="",
        auto_generate_monthly_fees=False,
        fee_due_day=10,
        institute_address="",
    ):
        return FeeSettingsRecord(
            institute_id=institute_id,
            upi_id=upi_id,
            upi_payee_name=upi_payee_name,
            default_monthly_fee=default_monthly_fee,
            upi_qr_image_url=upi_qr_image_url,
            auto_generate_monthly_fees=auto_generate_monthly_fees,
            fee_due_day=fee_due_day,
            institute_address=institute_address,
        )

    async def _fake_generate(
        session,
        *,
        institute_id,
        created_by_user_id,
        target_month=None,
    ):
        return MonthlyFeeGenerationResult(
            billing_month=target_month or "2026-11",
            fee_label="November 2026 - Monthly Tuition Fee",
            created_count=12,
            skipped_existing_count=3,
            skipped_no_fee_count=1,
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.fees.upsert_fee_settings",
        _fake_upsert_fee_settings,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.fees.generate_current_month_fees",
        _fake_generate,
    )

    put_resp = client.put(
        "/v1/fees/settings",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
        json={
            "upi_id": "apex@upi",
            "upi_payee_name": "Apex Coaching",
            "default_monthly_fee": 2000,
            "auto_generate_monthly_fees": True,
            "fee_due_day": 15,
            "institute_address": "2nd Floor, Station Road, Jaipur",
        },
    )
    assert put_resp.status_code == 200
    saved = put_resp.json()["settings"]
    assert saved["auto_generate_monthly_fees"] is True
    assert saved["fee_due_day"] == 15
    assert saved["institute_address"] == "2nd Floor, Station Road, Jaipur"

    gen_resp = client.post(
        "/v1/fees/generate-monthly",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
        json={"billing_month": "2026-11"},
    )
    assert gen_resp.status_code == 200
    body = gen_resp.json()
    assert body["created_count"] == 12
    assert body["skipped_existing_count"] == 3
    assert body["skipped_no_fee_count"] == 1
    assert body["fee_label"] == "November 2026 - Monthly Tuition Fee"


def test_teacher_cannot_trigger_monthly_fee_generation(monkeypatch) -> None:
    client, user_id, inst_id = _make_client(role="teacher", monkeypatch=monkeypatch)
    token = _issue_token(user_id, email="teacher@apex.in")

    resp = client.post(
        "/v1/fees/generate-monthly",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
        json={},
    )
    assert resp.status_code == 403


@pytest.mark.anyio
async def test_generate_current_month_fees_deduplicates_and_uses_batch_fee() -> None:
    inst_id = uuid4()
    creator_id = uuid4()
    s_with_batch = uuid4()
    s_default_only = uuid4()
    s_already_billed = uuid4()

    def _stu(sid: UUID, name: str) -> SimpleNamespace:
        return SimpleNamespace(
            id=sid,
            full_name=name,
            roll_number="CD-01",
            phone_e164="+919876543210",
            parent_name="Parent",
            parent_phone_e164="+919876543211",
        )

    class _MockAsyncSession:
        def __init__(self) -> None:
            self.added: list[object] = []
            self.calls = 0

        async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
            self.calls += 1
            if self.calls == 1:
                # 1. InstituteFeeSetting
                return SimpleNamespace(
                    scalar_one_or_none=lambda: SimpleNamespace(
                        default_monthly_fee=1800,
                        fee_due_day=12,
                    )
                )
            if self.calls == 2:
                # 2. Active students in institute
                return SimpleNamespace(
                    scalars=lambda: SimpleNamespace(
                        all=lambda: [
                            _stu(s_with_batch, "Aarav"),
                            _stu(s_default_only, "Bhavna"),
                            _stu(s_already_billed, "Chirag"),
                        ]
                    )
                )
            if self.calls == 3:
                # 3. Enrollments + batch fees
                return SimpleNamespace(
                    all=lambda: [
                        (s_with_batch, "Class 12 Physics", 3200),
                        (s_already_billed, "Class 12 Physics", 3200),
                    ]
                )
            # 4. Existing fee student_ids for billing_month / fee_label
            return SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: [s_already_billed])
            )

        def add(self, obj: object) -> None:
            self.added.append(obj)

        async def flush(self) -> None:
            return None

    session = _MockAsyncSession()

    result = await generate_current_month_fees(
        session,  # type: ignore[arg-type]
        institute_id=inst_id,
        created_by_user_id=creator_id,
        target_month="2026-11",
    )

    assert result.created_count == 2
    assert result.skipped_existing_count == 1
    assert result.skipped_no_fee_count == 0
    assert len(session.added) == 2

    amounts_by_student = {row.student_id: float(row.amount) for row in session.added}  # type: ignore[attr-defined]
    assert amounts_by_student[s_with_batch] == 3200.0
    assert amounts_by_student[s_default_only] == 1800.0
    assert all(row.due_date == date(2026, 11, 12) for row in session.added)  # type: ignore[attr-defined]
