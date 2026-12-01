"""Tests for Step 4: student fee override, UPI/Cash split totals, 1-click batch promotion, and academic history."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.stage4_repo import (
    AcademicHistoryRecord,
    BatchPromotionResult,
    FeeSettingsRecord,
    StudentFeeRecord,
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


def _make_client(*, role: str = "owner", monkeypatch=None) -> tuple[TestClient, UUID, UUID]:  # noqa: ANN001
    resolved_user = uuid4()
    resolved_inst = uuid4()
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


def test_migration_014_adds_step4_columns_and_archive_table() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "014_step4_fees_promotion_and_session_history.sql"
    )
    sql = sql_path.read_text(encoding="utf-8").lower()

    assert "alter table students" in sql
    assert "add column if not exists monthly_fee numeric" in sql
    assert "alter table student_fees" in sql
    assert "add column if not exists is_previous_session_due boolean" in sql
    assert "create table if not exists academic_session_archives" in sql
    assert "academic_session_archives_tenant_policy" in sql


def test_fees_endpoint_returns_upi_cash_bank_split_and_prev_session_flag(monkeypatch) -> None:
    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(user_id)

    async def _fake_get_fee_settings(session, *, institute_id, fallback_institute_name=""):  # noqa: ANN001, ANN202
        return FeeSettingsRecord(
            institute_id=institute_id,
            upi_id="apex@upi",
            upi_payee_name="Apex Coaching",
            default_monthly_fee=2000.0,
        )

    async def _fake_list_fees(session, *, institute_id):  # noqa: ANN001, ANN202
        now = datetime.now(UTC)
        return [
            StudentFeeRecord(
                id=uuid4(),
                institute_id=institute_id,
                student_id=uuid4(),
                student_name="Aarav Sharma",
                roll_number="A-1",
                phone_e164="+919876543210",
                parent_name="Rajesh",
                parent_phone_e164="+919876543211",
                fee_label="Nov Fee",
                billing_month="2026-11",
                amount=2500.0,
                due_date=date(2026, 11, 10),
                status="paid",
                paid_at=now,
                payment_mode="upi",
                receipt_number="RCP-2026-0001",
                notes="",
                created_at=now,
            ),
            StudentFeeRecord(
                id=uuid4(),
                institute_id=institute_id,
                student_id=uuid4(),
                student_name="Diya Verma",
                roll_number="A-2",
                phone_e164="+919876543212",
                parent_name="Suresh",
                parent_phone_e164="+919876543213",
                fee_label="Nov Fee",
                billing_month="2026-11",
                amount=1500.0,
                due_date=date(2026, 11, 10),
                status="paid",
                paid_at=now,
                payment_mode="cash",
                receipt_number="RCP-2026-0002",
                notes="",
                created_at=now,
            ),
            StudentFeeRecord(
                id=uuid4(),
                institute_id=institute_id,
                student_id=uuid4(),
                student_name="Kabir Singh",
                roll_number="A-3",
                phone_e164="+919876543214",
                parent_name="Vikram",
                parent_phone_e164="+919876543215",
                fee_label="Oct Fee",
                billing_month="2026-10",
                amount=1800.0,
                due_date=date(2026, 10, 10),
                status="pending",
                paid_at=None,
                payment_mode="",
                receipt_number="",
                notes="",
                created_at=now,
                is_previous_session_due=True,
                session_label="2025-26",
            ),
        ]

    monkeypatch.setattr("coachingdesk.api.routes.fees.get_fee_settings", _fake_get_fee_settings)
    monkeypatch.setattr("coachingdesk.api.routes.fees.list_institute_fees", _fake_list_fees)

    res = client.get(
        "/v1/fees",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": str(inst_id),
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["summary"]["total_collected"] == 4000.0
    assert body["summary"]["upi_collected"] == 2500.0
    assert body["summary"]["cash_collected"] == 1500.0
    assert body["summary"]["total_pending"] == 1800.0
    pending_fee = [f for f in body["fees"] if f["status"] == "pending"][0]
    assert pending_fee["is_previous_session_due"] is True
    assert pending_fee["session_label"] == "2025-26"


def test_owner_can_promote_batch_and_read_academic_history(monkeypatch) -> None:
    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(user_id)
    batch_id = uuid4()
    archive_id = uuid4()

    async def _fake_promote_batch(session, **kwargs):  # noqa: ANN001, ANN202
        return BatchPromotionResult(
            batch=SimpleNamespace(
                id=batch_id,
                institute_id=inst_id,
                name=kwargs["new_name"],
                subject="Maths",
                schedule_text=kwargs.get("schedule_text") or "Mon-Sat 4 PM",
                teacher_user_id=None,
                teacher_name="Meera Nair",
                student_count=12,
                monthly_fee=kwargs.get("new_monthly_fee"),
            ),
            promoted_student_count=12,
            archived_session_id=archive_id,
            session_label="2025-26",
            carried_dues_count=2,
            carried_dues_total=3600.0,
        )

    async def _fake_list_history(session, *, institute_id, student_id=None):  # noqa: ANN001, ANN202
        return [
            AcademicHistoryRecord(
                id=archive_id,
                institute_id=institute_id,
                batch_id=batch_id,
                session_label="2025-26",
                old_batch_name="Class 8",
                new_batch_name="Class 9",
                archived_at=datetime.now(UTC),
                summary={
                    "promoted_student_count": 12,
                    "carried_dues_count": 2,
                    "carried_dues_total": 3600.0,
                    "attendance": [],
                    "tests": [],
                    "fee_receipts": [],
                    "notices": [],
                },
            )
        ]

    monkeypatch.setattr(
        "coachingdesk.api.routes.batches.promote_batch_and_archive_session",
        _fake_promote_batch,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.batches.list_academic_history",
        _fake_list_history,
    )

    promo_res = client.post(
        f"/v1/batches/{batch_id}/promote",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": str(inst_id),
        },
        json={
            "new_name": "Class 9",
            "new_monthly_fee": 2500,
            "session_label": "2025-26",
            "archive_prior_session": True,
        },
    )
    assert promo_res.status_code == 200
    promo_data = promo_res.json()
    assert promo_data["batch"]["name"] == "Class 9"
    assert promo_data["promoted_student_count"] == 12
    assert promo_data["carried_dues_count"] == 2

    hist_res = client.get(
        "/v1/academic-history",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": str(inst_id),
        },
    )
    assert hist_res.status_code == 200
    hist_data = hist_res.json()
    assert len(hist_data["history"]) == 1
    assert hist_data["history"][0]["old_batch_name"] == "Class 8"
    assert hist_data["history"][0]["new_batch_name"] == "Class 9"
