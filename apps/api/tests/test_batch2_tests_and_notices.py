"""Tests for Batch 2 upgrades: Test Subject, Coaching Notice Board, and Student Portal Notices."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session, get_user_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.operations_repo import NoticeRecord, TestMarkRecord, TestRecord
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _issue_token(
    user_id: UUID,
    *,
    email: str = "owner@apex.in",
    extra: dict[str, object] | None = None,
) -> str:
    payload: dict[str, object] = {
        "sub": str(user_id),
        "aud": "authenticated",
        "iss": f"{TEST_SUPABASE_URL}/auth/v1",
        "email": email,
        "role": "authenticated",
        "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
    }
    if extra:
        payload.update(extra)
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

    async def _fake_get_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        if institute_id != resolved_inst:
            return None
        return SimpleNamespace(
            institute_id=resolved_inst,
            institute_name="Apex Coaching Classes",
            institute_slug="apex-coaching",
            role=role,
        )

    if monkeypatch is not None:
        monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_get_membership)

    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_user_db_session] = _override_db
    return TestClient(app), resolved_user, resolved_inst


def test_migration_011_defines_subject_and_notices_rls() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "011_batch2_tests_subject_and_notices.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")
    assert "ADD COLUMN IF NOT EXISTS subject TEXT" in sql
    assert "CREATE TABLE IF NOT EXISTS notices" in sql
    assert "ALTER TABLE notices ENABLE ROW LEVEL SECURITY" in sql
    assert "ALTER TABLE notices FORCE ROW LEVEL SECURITY" in sql
    assert "app.institute_id" in sql


def test_create_test_passes_subject_and_returns_it(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(role="faculty", monkeypatch=monkeypatch)
    batch_id = uuid4()
    student_id = uuid4()
    captured: dict[str, object] = {}

    async def _fake_create_test(session, **kwargs):  # noqa: ANN001, ANN202
        captured.update(kwargs)
        return TestRecord(
            id=uuid4(),
            batch_id=batch_id,
            title=kwargs["title"],
            subject=kwargs["subject"],
            test_date=kwargs["test_date"],
            max_marks=kwargs["max_marks"],
            marks=[
                TestMarkRecord(
                    student_id=student_id,
                    student_name="Aarav Sharma",
                    roll_number="A-101",
                    marks_obtained=45.0,
                    remarks="Great job",
                )
            ],
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.academics.create_test_with_marks",
        _fake_create_test,
    )

    token = _issue_token(user_id, email="teacher@apex.in")
    res = client.post(
        f"/v1/batches/{batch_id}/tests",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
        json={
            "title": "Unit Test 1",
            "subject": "Physics",
            "test_date": date.today().isoformat(),
            "max_marks": 50,
            "entries": [
                {"student_id": str(student_id), "marks_obtained": 45, "remarks": "Great job"}
            ],
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["test"]["subject"] == "Physics"
    assert captured["institute_id"] == inst_id
    assert captured["subject"] == "Physics"


def test_notices_crud_and_role_permissions(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    notice_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_list_notices(session, *, institute_id):  # noqa: ANN001, ANN202
        assert institute_id == inst_id
        return [
            NoticeRecord(
                id=notice_id,
                institute_id=inst_id,
                batch_id=None,
                batch_name="All Batches",
                title="Diwali Holiday",
                message="Kal coaching band rahegi.",
                priority="holiday",
                is_active=True,
                created_by_name="owner@apex.in",
                created_at=now,
            )
        ]

    async def _fake_create_notice(session, **kwargs):  # noqa: ANN001, ANN202
        assert kwargs["institute_id"] == inst_id
        return NoticeRecord(
            id=notice_id,
            institute_id=inst_id,
            batch_id=kwargs["batch_id"],
            batch_name="All Batches",
            title=kwargs["title"],
            message=kwargs["message"],
            priority=kwargs["priority"],
            is_active=True,
            created_by_name=kwargs["created_by_name"],
            created_at=now,
        )

    async def _fake_delete_notice(session, *, institute_id, notice_id):  # noqa: ANN001, ANN202
        assert institute_id == inst_id

    monkeypatch.setattr(
        "coachingdesk.api.routes.notices.list_institute_notices",
        _fake_list_notices,
    )
    monkeypatch.setattr("coachingdesk.api.routes.notices.create_notice", _fake_create_notice)
    monkeypatch.setattr("coachingdesk.api.routes.notices.delete_notice", _fake_delete_notice)

    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    list_res = client.get("/v1/notices", headers=headers)
    assert list_res.status_code == 200
    assert list_res.json()["notices"][0]["priority"] == "holiday"

    create_res = client.post(
        "/v1/notices",
        headers=headers,
        json={
            "title": "Half-Yearly Exam",
            "message": "Monday se test series shuru hogi.",
            "batch_id": None,
            "priority": "exam",
        },
    )
    assert create_res.status_code == 201
    assert create_res.json()["notice"]["priority"] == "exam"

    del_res = client.delete(f"/v1/notices/{notice_id}", headers=headers)
    assert del_res.status_code == 204

    extra_res = client.post(
        "/v1/notices",
        headers=headers,
        json={
            "title": "Sunday Extra Class",
            "message": "10 AM par Physics doubt session hoga.",
            "batch_id": None,
            "priority": "extra_class",
        },
    )
    assert extra_res.status_code == 201
    assert extra_res.json()["notice"]["priority"] == "extra_class"


def test_student_overview_includes_notices_and_test_subject(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    student_id = uuid4()

    async def _fake_overview(session, **kwargs):  # noqa: ANN001, ANN202
        return {
            "student_id": str(student_id),
            "institute_id": str(inst_id),
            "institute_name": "Apex Coaching",
            "student_name": "Aarav Sharma",
            "phone_e164": "+919876543210",
            "roll_number": "A-101",
            "course": "Class 12",
            "parent_name": "Rajesh Sharma",
            "parent_phone_e164": "+919811112222",
            "login_pin": "1234",
            "attendance_summary": {
                "total_classes": 10,
                "present_count": 9,
                "late_count": 0,
                "absent_count": 1,
                "percentage": 90,
            },
            "batches": [],
            "marks": [
                {
                    "test_id": str(uuid4()),
                    "batch_id": str(uuid4()),
                    "batch_name": "Physics Morning",
                    "title": "Optics Test",
                    "subject": "Physics",
                    "test_date": "2026-11-30",
                    "marks_obtained": 44,
                    "max_marks": 50,
                    "percentage": 88,
                    "remarks": "Very good",
                }
            ],
            "materials": [],
            "fees": [],
            "practice_papers": [],
            "notices": [
                {
                    "id": str(uuid4()),
                    "batch_id": None,
                    "batch_name": "All Batches",
                    "title": "Holiday Notice",
                    "message": "Tomorrow is a holiday.",
                    "priority": "holiday",
                    "created_by_name": "Owner",
                    "created_at": datetime.now(UTC).isoformat(),
                }
            ],
        }

    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.get_student_overview",
        _fake_overview,
    )

    token = _issue_token(
        user_id,
        extra={
            "app_metadata": {
                "role": "student",
                "student_id": str(student_id),
                "institute_id": str(inst_id),
            }
        },
    )
    res = client.get("/v1/student/overview", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    data = res.json()
    assert data["marks"][0]["subject"] == "Physics"
    assert len(data["notices"]) == 1
    assert data["notices"][0]["priority"] == "holiday"
