"""Tests for Fees & UPI persistence, single-statement auto-DDL, bulk fees, and fee deletion."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.operations_repo import NotFoundError
from coachingdesk.db.stage4_repo import FeeSettingsRecord, StudentFeeRecord
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _issue_token(user_id: UUID, email: str = "owner@apex.in") -> str:
    payload = {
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
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def _make_client(*, role: str = "owner", monkeypatch=None):  # noqa: ANN001, ANN202
    user_id = uuid4()
    inst_id = uuid4()
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    async def _fake_get_active_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        if institute_id != inst_id:
            return None
        return SimpleNamespace(
            institute_id=inst_id,
            institute_name="Apex Classes",
            institute_slug="apex-classes",
            role=role,
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_get_active_membership)
    app.dependency_overrides[get_db_session] = _override_db
    return TestClient(app), user_id, inst_id


def test_migration_007_has_upi_qr_url_and_owner_update_policy() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "007_fees_upi_qr_persistence.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")

    assert "upi_qr_url" in sql
    assert "institutes_update_owner_policy" in sql


def test_create_paid_fee_bulk_batch_fees_qr_url_and_delete_fee(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(monkeypatch=monkeypatch)
    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}
    stu_id = uuid4()
    batch_id = uuid4()
    fee_id = uuid4()
    missing_fee_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_create_fee(session, **kwargs):  # noqa: ANN003, ANN202
        return StudentFeeRecord(
            id=fee_id,
            institute_id=kwargs["institute_id"],
            student_id=kwargs["student_id"],
            student_name="Aarav Sharma",
            roll_number="A-101",
            phone_e164="+919988776655",
            parent_name="Rajesh Sharma",
            parent_phone_e164="+919988776600",
            fee_label=kwargs["fee_label"],
            billing_month=kwargs["billing_month"],
            amount=kwargs["amount"],
            due_date=kwargs["due_date"],
            status=kwargs["status"],
            paid_at=now if kwargs["status"] == "paid" else None,
            payment_mode=kwargs["payment_mode"],
            receipt_number="RCP-202611-AABBCC" if kwargs["status"] == "paid" else "",
            notes=kwargs["notes"],
            created_at=now,
            batch_names=["Class 12"],
        )

    async def _fake_bulk_create(session, **kwargs):  # noqa: ANN003, ANN202
        return [
            StudentFeeRecord(
                id=uuid4(),
                institute_id=kwargs["institute_id"],
                student_id=uuid4(),
                student_name="Diya Verma",
                roll_number="A-102",
                phone_e164="+919988776611",
                parent_name="Neha Verma",
                parent_phone_e164="+919988776622",
                fee_label=kwargs["fee_label"],
                billing_month=kwargs["billing_month"],
                amount=kwargs["amount"],
                due_date=kwargs["due_date"],
                status="pending",
                paid_at=None,
                payment_mode="",
                receipt_number="",
                notes="",
                created_at=now,
                batch_names=["Class 12"],
            )
        ]

    async def _fake_upsert_settings(session, **kwargs):  # noqa: ANN003, ANN202
        return FeeSettingsRecord(
            institute_id=kwargs["institute_id"],
            upi_id=kwargs["upi_id"],
            upi_payee_name=kwargs["upi_payee_name"],
            default_monthly_fee=kwargs["default_monthly_fee"],
            upi_qr_image_url=kwargs["upi_qr_image_url"],
        )

    async def _fake_delete_fee(session, *, institute_id, fee_id):  # noqa: ANN001, ANN202
        if fee_id == missing_fee_id:
            raise NotFoundError("Fee record nahi mila")
        return None

    monkeypatch.setattr("coachingdesk.api.routes.fees.create_student_fee", _fake_create_fee)
    monkeypatch.setattr("coachingdesk.api.routes.fees.create_bulk_batch_fees", _fake_bulk_create)
    monkeypatch.setattr("coachingdesk.api.routes.fees.upsert_fee_settings", _fake_upsert_settings)
    monkeypatch.setattr("coachingdesk.api.routes.fees.delete_student_fee", _fake_delete_fee)

    res_paid = client.post(
        "/v1/fees",
        headers=headers,
        json={
            "student_id": str(stu_id),
            "fee_label": "December Tuition Fee",
            "billing_month": "2026-12",
            "amount": 1800,
            "due_date": "2026-12-10",
            "status": "paid",
            "payment_mode": "cash",
        },
    )
    assert res_paid.status_code == 201
    assert res_paid.json()["fee"]["status"] == "paid"
    assert res_paid.json()["fee"]["batch_names"] == ["Class 12"]

    res_bulk = client.post(
        "/v1/fees/bulk",
        headers=headers,
        json={
            "batch_id": str(batch_id),
            "fee_label": "December Tuition Fee",
            "billing_month": "2026-12",
            "amount": 1500,
            "due_date": "2026-12-10",
        },
    )
    assert res_bulk.status_code == 201
    assert res_bulk.json()["created_count"] == 1

    res_qr = client.put(
        "/v1/fees/settings",
        headers=headers,
        json={
            "upi_id": "apex@upi",
            "upi_payee_name": "Apex Classes",
            "default_monthly_fee": 1500,
            "upi_qr_image_url": "https://example.supabase.co/storage/v1/object/public/coachingdesk-assets/upi-qr/test.png",
        },
    )
    assert res_qr.status_code == 200
    assert res_qr.json()["settings"]["upi_qr_image_url"].endswith("test.png")

    res_del = client.delete(f"/v1/fees/{fee_id}", headers=headers)
    assert res_del.status_code == 204

    res_missing = client.delete(f"/v1/fees/{missing_fee_id}", headers=headers)
    assert res_missing.status_code == 404
