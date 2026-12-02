"""Tests for Stage 4 Fees & UPI settings, AI Test Generator, and RLS migration."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.stage4_repo import (
    AiPracticePaperRecord,
    FeeSettingsRecord,
    StudentFeeRecord,
)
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
    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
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


def test_migration_003_has_rls_on_all_stage4_tables() -> None:
    sql_path = Path(__file__).resolve().parents[1] / "migrations" / "003_fees_and_ai_papers.sql"
    sql = sql_path.read_text(encoding="utf-8")

    for table in ("institute_fee_settings", "student_fees", "ai_practice_papers"):
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;" in sql
        assert f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY;" in sql


def test_owner_can_save_upi_settings_and_teacher_is_blocked(monkeypatch) -> None:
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

    owner_client, owner_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    owner_token = _issue_token(owner_id)
    resp = owner_client.put(
        "/v1/fees/settings",
        headers={"Authorization": f"Bearer {owner_token}", "X-Institute-Id": str(inst_id)},
        json={
            "upi_id": "apexcoaching@upi",
            "upi_payee_name": "Apex Coaching Classes",
            "default_monthly_fee": 2500,
        },
    )
    assert resp.status_code == 200
    assert resp.json()["settings"]["upi_id"] == "apexcoaching@upi"

    bad_resp = owner_client.put(
        "/v1/fees/settings",
        headers={"Authorization": f"Bearer {owner_token}", "X-Institute-Id": str(inst_id)},
        json={"upi_id": "invalid-upi-without-at", "default_monthly_fee": 2500},
    )
    assert bad_resp.status_code == 422

    teacher_client, teacher_id, inst_id_2 = _make_client(role="faculty", monkeypatch=monkeypatch)
    teacher_token = _issue_token(teacher_id, email="teacher@apex.in")
    forbidden_resp = teacher_client.put(
        "/v1/fees/settings",
        headers={"Authorization": f"Bearer {teacher_token}", "X-Institute-Id": str(inst_id_2)},
        json={"upi_id": "apex@upi", "default_monthly_fee": 2000},
    )
    assert forbidden_resp.status_code == 403


def test_owner_can_create_fee_and_mark_paid_with_receipt(monkeypatch) -> None:
    student_id = uuid4()
    fee_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_create_fee(session, **kwargs):  # noqa: ANN001, ANN202
        return StudentFeeRecord(
            id=fee_id,
            institute_id=kwargs["institute_id"],
            student_id=student_id,
            student_name="Aarav Sharma",
            roll_number="A-101",
            phone_e164="+919876543210",
            parent_name="Sanjay Sharma",
            parent_phone_e164="+919876500101",
            fee_label=kwargs["fee_label"],
            billing_month=kwargs["billing_month"],
            amount=kwargs["amount"],
            due_date=kwargs["due_date"],
            status="pending",
            paid_at=None,
            payment_mode="",
            receipt_number="",
            notes=kwargs["notes"],
            created_at=now,
        )

    async def _fake_update_status(session, *, institute_id, fee_id, status, payment_mode):  # noqa: ANN001, ANN202
        return StudentFeeRecord(
            id=fee_id,
            institute_id=institute_id,
            student_id=student_id,
            student_name="Aarav Sharma",
            roll_number="A-101",
            phone_e164="+919876543210",
            parent_name="Sanjay Sharma",
            parent_phone_e164="+919876500101",
            fee_label="November 2026 - Tuition Fee",
            billing_month="2026-11",
            amount=2500.0,
            due_date=date(2026, 11, 10),
            status=status,
            paid_at=now if status == "paid" else None,
            payment_mode=payment_mode,
            receipt_number="RCP-202611-AB12CD" if status == "paid" else "",
            notes="",
            created_at=now,
        )

    monkeypatch.setattr("coachingdesk.api.routes.fees.create_student_fee", _fake_create_fee)
    monkeypatch.setattr("coachingdesk.api.routes.fees.update_fee_status", _fake_update_status)

    client, owner_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(owner_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    create_resp = client.post(
        "/v1/fees",
        headers=headers,
        json={
            "student_id": str(student_id),
            "fee_label": "November 2026 - Tuition Fee",
            "billing_month": "2026-11",
            "amount": 2500,
            "due_date": "2026-11-10",
        },
    )
    assert create_resp.status_code == 201
    assert create_resp.json()["fee"]["status"] == "pending"

    paid_resp = client.patch(
        f"/v1/fees/{fee_id}/status",
        headers=headers,
        json={"status": "paid", "payment_mode": "upi"},
    )
    assert paid_resp.status_code == 200
    assert paid_resp.json()["fee"]["status"] == "paid"
    assert paid_resp.json()["fee"]["receipt_number"] == "RCP-202611-AB12CD"


def test_teacher_can_generate_all_question_types_and_publish(monkeypatch) -> None:
    batch_id = uuid4()
    paper_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_create_paper(session, **kwargs):  # noqa: ANN001, ANN202
        return AiPracticePaperRecord(
            id=paper_id,
            institute_id=kwargs["institute_id"],
            batch_id=kwargs["batch_id"],
            title=kwargs["title"],
            class_level=kwargs["class_level"],
            subject=kwargs["subject"],
            topic=kwargs["topic"],
            question_type=kwargs["question_type"],
            difficulty=kwargs["difficulty"],
            total_marks=kwargs["total_marks"],
            questions=kwargs["questions"],
            generator_source=kwargs["generator_source"],
            created_at=now,
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.ai_papers.create_batch_ai_paper",
        _fake_create_paper,
    )

    def _fake_gemini(api_key: str, prompt: str) -> dict[str, object]:
        _ = (api_key, prompt)
        return {
            "title": "Class 12 Physics: Electrostatics",
            "questions": [
                {
                    "question_type": "mcq",
                    "prompt": f"Electrostatics question {i}: What is the SI unit of electric flux?",
                    "marks": 1,
                    "options": ["N*m^2/C", "N/C", "C/m^2", "J/C"],
                    "correct_option_index": 0,
                    "answer_key": "(A) N*m^2/C",
                    "explanation": "Electric flux Phi = E*A has units (N/C)*m^2 = N*m^2/C.",
                }
                for i in range(1, 6)
            ],
        }

    monkeypatch.setattr(
        "coachingdesk.services.ai_papers._has_real_gemini_key",
        lambda settings: "test-gemini-key",
    )
    monkeypatch.setattr(
        "coachingdesk.services.ai_papers._call_gemini_sync",
        _fake_gemini,
    )

    client, teacher_id, inst_id = _make_client(role="faculty", monkeypatch=monkeypatch)
    token = _issue_token(teacher_id, email="teacher@apex.in")
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    for q_type in ("mcq", "short_answer", "long_answer", "mixed"):
        gen_resp = client.post(
            "/v1/ai-papers/generate",
            headers=headers,
            json={
                "class_level": "Class 12",
                "subject": "Physics",
                "topic": "Electrostatics",
                "num_questions": 5,
                "question_type": q_type,
                "difficulty": "medium",
            },
        )
        assert gen_resp.status_code == 200
        paper = gen_resp.json()["paper"]
        assert len(paper["questions"]) == 5
        assert paper["generator_source"] == "gemini"

    pub_resp = client.post(
        f"/v1/batches/{batch_id}/ai-papers",
        headers=headers,
        json={
            "title": paper["title"],
            "class_level": paper["class_level"],
            "subject": paper["subject"],
            "topic": paper["topic"],
            "question_type": paper["question_type"],
            "difficulty": paper["difficulty"],
            "generator_source": paper["generator_source"],
            "questions": paper["questions"],
        },
    )
    assert pub_resp.status_code == 201
    assert pub_resp.json()["paper"]["id"] == str(paper_id)


def test_student_overview_includes_fees_and_practice_papers(monkeypatch) -> None:
    async def _fake_overview(session, *, user_id, phone_e164):  # noqa: ANN001, ANN202
        return {
            "student_name": "Aarav Sharma",
            "phone_e164": phone_e164,
            "attendance_summary": {
                "total_classes": 10,
                "present_count": 9,
                "late_count": 0,
                "absent_count": 1,
                "percentage": 90,
            },
            "batches": [],
            "marks": [],
            "materials": [],
            "fees": [
                {
                    "id": str(uuid4()),
                    "institute_id": str(uuid4()),
                    "institute_name": "Apex Coaching Classes",
                    "upi_id": "apex@upi",
                    "upi_payee_name": "Apex Coaching Classes",
                    "fee_label": "November 2026 - Tuition Fee",
                    "billing_month": "2026-11",
                    "amount": 2500.0,
                    "due_date": "2026-11-10",
                    "status": "paid",
                    "paid_at": datetime.now(UTC).isoformat(),
                    "payment_mode": "upi",
                    "receipt_number": "RCP-202611-AA11BB",
                    "notes": "",
                }
            ],
            "practice_papers": [],
        }

    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.get_student_overview",
        _fake_overview,
    )

    client, stu_id, _ = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(stu_id, email="", phone="+919876543210")
    resp = client.get("/v1/student/overview", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["fees"]) == 1
    assert body["fees"][0]["receipt_number"] == "RCP-202611-AA11BB"
    assert body["practice_papers"] == []
