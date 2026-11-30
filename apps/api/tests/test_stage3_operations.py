"""Tests for Stage 3 coaching operations routes, validations, and RLS migration."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.operations_repo import (
    AttendanceEntryRecord,
    BatchRecord,
    StaffMemberRecord,
    StudentRecord,
    StudyMaterialRecord,
    TestMarkRecord,
    TestRecord,
    normalize_phone_e164,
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


def test_phone_normalization_indian_mobile() -> None:
    assert normalize_phone_e164("9876543210") == "+919876543210"
    assert normalize_phone_e164("098765 43210") == "+919876543210"
    assert normalize_phone_e164("+91 98765-43210") == "+919876543210"


def test_migration_002_has_rls_on_all_stage3_tables() -> None:
    sql_path = Path(__file__).resolve().parents[1] / "migrations" / "002_coaching_operations.sql"
    sql = sql_path.read_text(encoding="utf-8")

    for table in (
        "staff_invites",
        "batches",
        "students",
        "batch_enrollments",
        "attendance_records",
        "tests",
        "test_marks",
        "study_materials",
    ):
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;" in sql
        assert f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY;" in sql


def test_owner_can_create_batch_and_teacher_is_blocked(monkeypatch) -> None:
    batch_id = uuid4()

    async def _fake_create_batch(session, **kwargs):  # noqa: ANN001, ANN202
        return BatchRecord(
            id=batch_id,
            institute_id=kwargs["institute_id"],
            name=kwargs["name"],
            subject=kwargs["subject"],
            schedule_text=kwargs["schedule_text"],
            teacher_user_id=kwargs["teacher_user_id"],
            teacher_name=kwargs["teacher_name"],
            student_count=0,
        )

    monkeypatch.setattr("coachingdesk.api.routes.batches.create_batch", _fake_create_batch)

    owner_client, owner_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    owner_token = _issue_token(owner_id)
    resp = owner_client.post(
        "/v1/batches",
        headers={"Authorization": f"Bearer {owner_token}", "X-Institute-Id": str(inst_id)},
        json={
            "name": "Class 12 Physics - Morning",
            "subject": "Physics",
            "schedule_text": "Mon-Sat • 04:00 PM - 05:30 PM",
            "teacher_name": "Prof. Ananya Verma",
        },
    )
    assert resp.status_code == 201
    assert resp.json()["batch"]["name"] == "Class 12 Physics - Morning"

    teacher_client, teacher_id, inst_id_2 = _make_client(role="faculty", monkeypatch=monkeypatch)
    teacher_token = _issue_token(teacher_id, email="teacher@apex.in")
    forbidden_resp = teacher_client.post(
        "/v1/batches",
        headers={"Authorization": f"Bearer {teacher_token}", "X-Institute-Id": str(inst_id_2)},
        json={"name": "Batch X", "subject": "Math"},
    )
    assert forbidden_resp.status_code == 403


def test_owner_can_invite_staff_and_add_student(monkeypatch) -> None:
    staff_id = uuid4()
    student_id = uuid4()
    batch_id = uuid4()

    async def _fake_invite(session, **kwargs):  # noqa: ANN001, ANN202
        return StaffMemberRecord(
            id=staff_id,
            user_id=None,
            full_name=kwargs["full_name"],
            email=kwargs["email"],
            phone_e164="+919876512345",
            role=kwargs["role"],
            status="pending",
        )

    async def _fake_student(session, **kwargs):  # noqa: ANN001, ANN202
        return StudentRecord(
            id=student_id,
            institute_id=kwargs["institute_id"],
            full_name=kwargs["full_name"],
            phone_e164="+919876543210",
            parent_name=kwargs["parent_name"],
            parent_phone_e164="+919876500001",
            roll_number=kwargs["roll_number"],
            batch_ids=[batch_id],
        )

    monkeypatch.setattr("coachingdesk.api.routes.staff.create_staff_invite", _fake_invite)
    monkeypatch.setattr("coachingdesk.api.routes.students.create_student", _fake_student)

    client, user_id, inst_id = _make_client(role="owner", monkeypatch=monkeypatch)
    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    staff_resp = client.post(
        "/v1/staff",
        headers=headers,
        json={"full_name": "Rohan Sir", "email": "rohan@apex.in", "phone": "9876512345"},
    )
    assert staff_resp.status_code == 201
    assert staff_resp.json()["member"]["status"] == "pending"

    student_resp = client.post(
        "/v1/students",
        headers=headers,
        json={
            "full_name": "Aarav Sharma",
            "phone": "9876543210",
            "parent_name": "Rajesh Sharma",
            "parent_phone": "9876500001",
            "roll_number": "A-101",
            "batch_id": str(batch_id),
        },
    )
    assert student_resp.status_code == 201
    assert student_resp.json()["student"]["phone_e164"] == "+919876543210"


def test_teacher_attendance_marks_and_materials(monkeypatch) -> None:
    batch_id = uuid4()
    student_id = uuid4()
    test_id = uuid4()
    mat_id = uuid4()

    async def _fake_save_att(session, **kwargs):  # noqa: ANN001, ANN202
        return [
            AttendanceEntryRecord(
                student_id=student_id,
                full_name="Aarav Sharma",
                roll_number="A-101",
                phone_e164="+919876543210",
                parent_name="Rajesh Sharma",
                parent_phone_e164="+919876500001",
                status="absent",
            )
        ]

    async def _fake_create_test(session, **kwargs):  # noqa: ANN001, ANN202
        return TestRecord(
            id=test_id,
            batch_id=batch_id,
            title=kwargs["title"],
            subject=kwargs.get("subject", "General"),
            test_date=kwargs["test_date"],
            max_marks=kwargs["max_marks"],
            marks=[
                TestMarkRecord(
                    student_id=student_id,
                    student_name="Aarav Sharma",
                    roll_number="A-101",
                    marks_obtained=44.0,
                    remarks="Good progress",
                )
            ],
        )

    async def _fake_create_material(session, **kwargs):  # noqa: ANN001, ANN202
        return StudyMaterialRecord(
            id=mat_id,
            batch_id=batch_id,
            title=kwargs["title"],
            material_type=kwargs["material_type"],
            description=kwargs["description"],
            resource_url=kwargs["resource_url"],
            created_at=datetime.now(UTC),
        )

    monkeypatch.setattr("coachingdesk.api.routes.attendance.save_batch_attendance", _fake_save_att)
    monkeypatch.setattr(
        "coachingdesk.api.routes.academics.create_test_with_marks",
        _fake_create_test,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.academics.create_study_material",
        _fake_create_material,
    )

    client, teacher_id, inst_id = _make_client(role="faculty", monkeypatch=monkeypatch)
    token = _issue_token(teacher_id, email="teacher@apex.in")
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    att_resp = client.put(
        f"/v1/batches/{batch_id}/attendance",
        headers=headers,
        json={
            "attendance_date": date.today().isoformat(),
            "entries": [{"student_id": str(student_id), "status": "absent"}],
        },
    )
    assert att_resp.status_code == 200
    assert att_resp.json()["entries"][0]["status"] == "absent"

    bad_test_resp = client.post(
        f"/v1/batches/{batch_id}/tests",
        headers=headers,
        json={
            "title": "Unit Test 1",
            "max_marks": 50,
            "entries": [{"student_id": str(student_id), "marks_obtained": 65}],
        },
    )
    assert bad_test_resp.status_code == 422

    test_resp = client.post(
        f"/v1/batches/{batch_id}/tests",
        headers=headers,
        json={
            "title": "Unit Test 1",
            "max_marks": 50,
            "entries": [{"student_id": str(student_id), "marks_obtained": 44, "remarks": "Good"}],
        },
    )
    assert test_resp.status_code == 201
    assert test_resp.json()["test"]["marks"][0]["marks_obtained"] == 44.0

    mat_resp = client.post(
        f"/v1/batches/{batch_id}/materials",
        headers=headers,
        json={
            "title": "Electrostatics Chapter Notes",
            "material_type": "notes",
            "description": "Formula sheet + solved PYQs",
            "resource_url": "https://drive.google.com/example",
        },
    )
    assert mat_resp.status_code == 201
    assert mat_resp.json()["material"]["title"] == "Electrostatics Chapter Notes"


def test_student_overview_endpoint(monkeypatch) -> None:
    async def _fake_overview(session, *, user_id, phone_e164):  # noqa: ANN001, ANN202
        return {
            "student_name": "Aarav Sharma",
            "phone_e164": phone_e164,
            "attendance_summary": {
                "total_classes": 20,
                "present_count": 18,
                "late_count": 0,
                "absent_count": 2,
                "percentage": 90,
            },
            "batches": [],
            "marks": [],
            "materials": [],
        }

    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.get_student_overview",
        _fake_overview,
    )
    client, user_id, _ = _make_client(monkeypatch=monkeypatch)
    token = _issue_token(user_id, email="", phone="+919876543210")

    resp = client.get("/v1/student/overview", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json()["student_name"] == "Aarav Sharma"
    assert resp.json()["attendance_summary"]["percentage"] == 90
