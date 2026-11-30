"""Tests for Part 2: Custom UPI QR settings, public payment link, and UTR/screenshot proofs."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.stage4_repo import FeeSettingsRecord, StudentFeeRecord
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _issue_token(user_id: UUID, email: str = "owner@apex.in", phone: str | None = None) -> str:
    payload: dict[str, object] = {
        "sub": str(user_id),
        "aud": "authenticated",
        "iss": f"{TEST_SUPABASE_URL}/auth/v1",
        "email": email,
        "role": "authenticated",
        "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
    }
    if phone:
        payload["phone"] = phone
    return jwt.encode(payload, TEST_SECRET, algorithm="HS256")


class _StubSession:
    def __init__(self) -> None:
        self.rls_calls: list[tuple[str, str]] = []

    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        sql_text = str(stmt)
        if "set_config('app.public_fee_id'" in sql_text and params:
            self.rls_calls.append(("app.public_fee_id", str(params["public_fee_id"])))
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def _make_app_client(
    *,
    role: str = "owner",
    user_id: UUID | None = None,
    institute_id: UUID | None = None,
    monkeypatch=None,  # noqa: ANN001
) -> tuple[TestClient, UUID, UUID, _StubSession]:
    resolved_user = user_id or uuid4()
    resolved_inst = institute_id or uuid4()
    stub_session = _StubSession()
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield stub_session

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
    return TestClient(app), resolved_user, resolved_inst, stub_session


def test_migration_005_has_upi_qr_proofs_and_storage_bucket() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1] / "migrations" / "005_upi_qr_and_payment_proofs.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")

    assert "ADD COLUMN IF NOT EXISTS upi_qr_image_url" in sql
    assert "ADD COLUMN IF NOT EXISTS utr_number" in sql
    assert "ADD COLUMN IF NOT EXISTS payment_proof_url" in sql
    assert "'verification_pending'" in sql
    assert "coachingdesk-assets" in sql


def test_owner_can_save_custom_qr_image_url_and_invalid_url_rejected(monkeypatch) -> None:
    async def _fake_upsert(
        session,
        *,
        institute_id,
        upi_id,
        upi_payee_name,
        default_monthly_fee,
        upi_qr_image_url="",
    ):  # noqa: ANN001, ANN202
        return FeeSettingsRecord(
            institute_id=institute_id,
            upi_id=upi_id,
            upi_payee_name=upi_payee_name,
            default_monthly_fee=default_monthly_fee,
            upi_qr_image_url=upi_qr_image_url,
        )

    monkeypatch.setattr("coachingdesk.api.routes.fees.upsert_fee_settings", _fake_upsert)

    client, owner_id, inst_id, _ = _make_app_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(owner_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    ok_resp = client.put(
        "/v1/fees/settings",
        headers=headers,
        json={
            "upi_id": "apex@upi",
            "upi_payee_name": "Apex Classes",
            "default_monthly_fee": 3000,
            "upi_qr_image_url": "https://demo.supabase.co/storage/v1/object/public/coachingdesk-assets/qr.png",
        },
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["settings"]["upi_qr_image_url"].startswith("https://")

    bad_resp = client.put(
        "/v1/fees/settings",
        headers=headers,
        json={
            "upi_id": "apex@upi",
            "upi_qr_image_url": "javascript:alert(1)",
        },
    )
    assert bad_resp.status_code == 422


def test_public_fee_link_and_student_proof_submission_flow(monkeypatch) -> None:
    fee_id = uuid4()
    inst_id = uuid4()

    async def _fake_public_details(session, *, fee_id):  # noqa: ANN001, ANN202
        return {
            "student_name": "Aarav Sharma",
            "fee": {
                "id": str(fee_id),
                "institute_id": str(inst_id),
                "institute_name": "Apex Coaching",
                "upi_id": "apex@upi",
                "upi_payee_name": "Apex Coaching",
                "upi_qr_image_url": "",
                "fee_label": "November Fee",
                "billing_month": "2026-11",
                "amount": 2500.0,
                "due_date": "2026-11-10",
                "status": "pending",
                "paid_at": None,
                "payment_mode": "",
                "receipt_number": "",
                "utr_number": "",
                "payment_proof_url": "",
                "proof_submitted_at": None,
                "notes": "",
            },
        }

    async def _fake_submit_proof(
        session,
        *,
        fee_id,
        utr_number="",
        payment_proof_url="",
        user_id=None,
        phone_e164=None,
        is_public_link=False,
    ):  # noqa: ANN001, ANN202
        return {
            "id": str(fee_id),
            "institute_id": str(inst_id),
            "institute_name": "Apex Coaching",
            "upi_id": "apex@upi",
            "upi_payee_name": "Apex Coaching",
            "upi_qr_image_url": "",
            "fee_label": "November Fee",
            "billing_month": "2026-11",
            "amount": 2500.0,
            "due_date": "2026-11-10",
            "status": "verification_pending",
            "paid_at": None,
            "payment_mode": "upi",
            "receipt_number": "",
            "utr_number": utr_number,
            "payment_proof_url": payment_proof_url,
            "proof_submitted_at": datetime.now(UTC).isoformat(),
            "notes": "",
        }

    monkeypatch.setattr("coachingdesk.api.routes.fees.get_public_fee_details", _fake_public_details)
    monkeypatch.setattr("coachingdesk.api.routes.fees.submit_fee_payment_proof", _fake_submit_proof)
    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.submit_fee_payment_proof",
        _fake_submit_proof,
    )

    client, stu_id, _, stub_session = _make_app_client(
        role="owner",
        institute_id=inst_id,
        monkeypatch=monkeypatch,
    )

    get_resp = client.get(f"/v1/public/fees/{fee_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["student_name"] == "Aarav Sharma"
    assert ("app.public_fee_id", str(fee_id)) in stub_session.rls_calls

    proof_resp = client.post(
        f"/v1/public/fees/{fee_id}/proof",
        json={"utr_number": "432198765432", "payment_proof_url": ""},
    )
    assert proof_resp.status_code == 200
    assert proof_resp.json()["fee"]["status"] == "verification_pending"
    assert proof_resp.json()["fee"]["utr_number"] == "432198765432"

    stu_token = _issue_token(stu_id, email="", phone="+919876543210")
    stu_proof_resp = client.post(
        f"/v1/student/fees/{fee_id}/proof",
        headers={"Authorization": f"Bearer {stu_token}"},
        json={"utr_number": "998877665544"},
    )
    assert stu_proof_resp.status_code == 200
    assert stu_proof_resp.json()["fee"]["status"] == "verification_pending"


def test_list_fees_reports_verification_pending_count(monkeypatch) -> None:
    inst_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_settings(session, *, institute_id, fallback_institute_name=""):  # noqa: ANN001, ANN202
        return FeeSettingsRecord(
            institute_id=institute_id,
            upi_id="apex@upi",
            upi_payee_name="Apex",
            default_monthly_fee=2500,
        )

    async def _fake_fees(session, *, institute_id):  # noqa: ANN001, ANN202
        return [
            StudentFeeRecord(
                id=uuid4(),
                institute_id=institute_id,
                student_id=uuid4(),
                student_name="Aarav",
                roll_number="1",
                phone_e164="+919876543210",
                parent_name="Rajesh",
                parent_phone_e164="+919876500101",
                fee_label="Nov Fee",
                billing_month="2026-11",
                amount=2000.0,
                due_date=date(2026, 11, 10),
                status="verification_pending",
                paid_at=None,
                payment_mode="upi",
                receipt_number="",
                notes="",
                created_at=now,
                utr_number="432198765432",
            ),
            StudentFeeRecord(
                id=uuid4(),
                institute_id=institute_id,
                student_id=uuid4(),
                student_name="Diya",
                roll_number="2",
                phone_e164="+919876543211",
                parent_name="Neha",
                parent_phone_e164="+919876500102",
                fee_label="Nov Fee",
                billing_month="2026-11",
                amount=2500.0,
                due_date=date(2026, 11, 10),
                status="paid",
                paid_at=now,
                payment_mode="upi",
                receipt_number="RCP-1",
                notes="",
                created_at=now,
            ),
        ]

    monkeypatch.setattr("coachingdesk.api.routes.fees.get_fee_settings", _fake_settings)
    monkeypatch.setattr("coachingdesk.api.routes.fees.list_institute_fees", _fake_fees)

    client, owner_id, _, _ = _make_app_client(
        role="owner",
        institute_id=inst_id,
        monkeypatch=monkeypatch,
    )
    token = _issue_token(owner_id)
    resp = client.get(
        "/v1/fees",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
    )
    assert resp.status_code == 200
    summary = resp.json()["summary"]
    assert summary["verification_pending_count"] == 1
    assert summary["paid_count"] == 1
    assert summary["total_pending"] == 2000.0
    assert summary["total_collected"] == 2500.0
