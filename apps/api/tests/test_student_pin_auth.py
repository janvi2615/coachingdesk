"""Tests for Student / Parent Mobile + 4-digit PIN authentication and migration 004."""

import re
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.operations_repo import (
    InvalidCredentialsError,
    StudentRecord,
    generate_login_pin,
)
from coachingdesk.main import create_app


class _StubSession:
    def __init__(self) -> None:
        self.rls_calls: list[tuple[str, str]] = []

    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        sql_text = str(stmt)
        if "set_config('app.user_phone'" in sql_text and params:
            self.rls_calls.append(("app.user_phone", str(params["user_phone"])))
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def test_migration_004_adds_login_pin_safely() -> None:
    sql_path = Path(__file__).resolve().parents[1] / "migrations" / "004_student_login_pin.sql"
    sql = sql_path.read_text(encoding="utf-8")

    assert "ALTER TABLE students" in sql
    assert "ADD COLUMN IF NOT EXISTS login_pin" in sql


def test_generate_login_pin_is_always_four_digits() -> None:
    for _ in range(50):
        pin = generate_login_pin()
        assert re.fullmatch(r"\d{4}", pin)
        assert 1000 <= int(pin) <= 9999


def test_student_pin_login_issues_token_usable_on_student_overview(monkeypatch) -> None:
    student_id = uuid4()
    inst_id = uuid4()
    stub_session = _StubSession()

    async def _fake_auth(session, *, phone_raw, pin):  # noqa: ANN001, ANN202
        assert phone_raw == "+919876543210"
        assert pin == "4829"
        return StudentRecord(
            id=student_id,
            institute_id=inst_id,
            full_name="Aarav Sharma",
            phone_e164="+919876543210",
            parent_name="Rajesh Sharma",
            parent_phone_e164="+919876500101",
            roll_number="A-101",
            batch_ids=[],
            login_pin="4829",
        )

    async def _fake_overview(  # noqa: ANN001, ANN202
        session, *, user_id, phone_e164, institute_id=None, **kwargs
    ):
        assert user_id == student_id
        assert phone_e164 == "+919876543210"
        assert institute_id == inst_id
        assert kwargs.get("student_id") == student_id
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
            "fees": [],
            "practice_papers": [],
        }

    monkeypatch.setattr("coachingdesk.api.routes.auth.authenticate_student_by_pin", _fake_auth)

    async def _fake_active_sub(session, institute_id):  # noqa: ANN001, ANN202
        return SimpleNamespace(is_blocked=False)

    async def _fake_not_blocked(session, **kwargs):  # noqa: ANN001, ANN202
        return False

    monkeypatch.setattr(
        "coachingdesk.api.routes.auth.get_or_create_institute_subscription",
        _fake_active_sub,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.is_student_portal_blocked",
        _fake_not_blocked,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.get_student_overview",
        _fake_overview,
    )

    settings = Settings(
        _env_file=None,
        supabase_url="https://example.supabase.co",
        student_auth_secret="unit-test-student-secret-at-least-32-bytes",
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield stub_session

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    login_resp = client.post(
        "/v1/auth/student-login",
        json={"phone": "9876543210", "pin": "4829"},
    )
    assert login_resp.status_code == 200
    body = login_resp.json()
    assert body["student"]["full_name"] == "Aarav Sharma"
    assert body["student"]["phone_e164"] == "+919876543210"
    assert ("app.user_phone", "+919876543210") in stub_session.rls_calls

    token = body["access_token"]
    overview_resp = client.get(
        "/v1/student/overview",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert overview_resp.status_code == 200
    assert overview_resp.json()["student_name"] == "Aarav Sharma"
    assert overview_resp.json()["attendance_summary"]["percentage"] == 90

    # Student token must be blocked from staff institute endpoints.
    staff_resp = client.get(
        "/v1/batches",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
    )
    assert staff_resp.status_code == 403


def test_student_pin_login_rejects_wrong_pin_with_401(monkeypatch) -> None:
    stub_session = _StubSession()

    async def _fake_auth_fail(session, *, phone_raw, pin):  # noqa: ANN001, ANN202
        raise InvalidCredentialsError("Mobile number ya 4-digit PIN galat hai.")

    monkeypatch.setattr("coachingdesk.api.routes.auth.authenticate_student_by_pin", _fake_auth_fail)

    settings = Settings(
        _env_file=None,
        supabase_url="https://example.supabase.co",
        student_auth_secret="unit-test-student-secret-at-least-32-bytes",
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield stub_session

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    resp = client.post(
        "/v1/auth/student-login",
        json={"phone": "9876543210", "pin": "0000"},
    )
    assert resp.status_code == 401
