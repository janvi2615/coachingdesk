"""Tests for Part 3 teacher onboarding, batch assignment, proper naming, and Owner CRUD."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.operations_repo import (
    BatchRecord,
    PublicInviteContextRecord,
    StaffMemberRecord,
    StudentRecord,
    ValidationError,
    derive_name_from_email,
    format_proper_name,
)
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
            institute_name="Apex Coaching Classes",
            institute_slug="apex-coaching",
            role=role,
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_get_active_membership)
    app.dependency_overrides[get_db_session] = _override_db
    return TestClient(app), user_id, inst_id


def test_name_capitalization_helpers() -> None:
    assert format_proper_name("  rahul   SHARMA ") == "Rahul Sharma"
    assert format_proper_name("mrs. sunita rao") == "Mrs. Sunita Rao"
    assert format_proper_name("") == ""
    assert derive_name_from_email("rohan.verma@apex.in") == "Rohan Verma"
    assert derive_name_from_email("priya_sharma@coaching.co.in") == "Priya Sharma"


def test_migration_006_part3_schema_and_policies() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "006_part3_teacher_onboarding_and_crud.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")

    assert "assigned_batch_ids" in sql
    assert "monthly_fee" in sql
    assert "application/pdf" in sql
    assert "institute_memberships_update_policy" in sql
    assert "institute_memberships_delete_policy" in sql
    assert "institutes_public_invite_select_policy" in sql


def test_public_invite_context_endpoint(monkeypatch) -> None:  # noqa: ANN001
    client, _user_id, inst_id = _make_client(monkeypatch=monkeypatch)

    async def _fake_context(session, *, institute_id, email=None):  # noqa: ANN001, ANN202
        return PublicInviteContextRecord(
            institute_id=institute_id,
            institute_name="Apex Coaching Classes",
            invited_email=email or "",
            full_name="Rohan Verma",
            role="faculty",
            status="pending",
        )

    monkeypatch.setattr("coachingdesk.api.routes.staff.get_public_invite_context", _fake_context)

    res = client.get(
        f"/v1/public/invites/context?instituteId={inst_id}&email=rohan@apex.in",
    )
    assert res.status_code == 200
    body = res.json()
    assert body["institute_name"] == "Apex Coaching Classes"
    assert body["invited_email"] == "rohan@apex.in"
    assert body["full_name"] == "Rohan Verma"


def test_staff_invite_with_batches_edit_and_delete(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(monkeypatch=monkeypatch)
    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}
    batch_id = uuid4()
    staff_id = uuid4()

    async def _fake_invite(session, **kwargs):  # noqa: ANN003, ANN202
        return StaffMemberRecord(
            id=staff_id,
            user_id=None,
            full_name="Rohan Verma",
            email=kwargs["email"],
            phone_e164="+919876500001",
            role=kwargs["role"],
            status="pending",
            assigned_batch_ids=kwargs["batch_ids"],
        )

    async def _fake_update(session, **kwargs):  # noqa: ANN003, ANN202
        return StaffMemberRecord(
            id=kwargs["staff_id"],
            user_id=None,
            full_name="Rohan K Verma",
            email="rohan@apex.in",
            phone_e164="+919876500001",
            role=kwargs["role"] or "faculty",
            status="pending",
            assigned_batch_ids=kwargs["batch_ids"] or [],
        )

    async def _fake_delete(session, *, institute_id, staff_id):  # noqa: ANN001, ANN202
        if str(staff_id) == "00000000-0000-0000-0000-000000000001":
            raise ValidationError("Institute owner ko remove nahi kiya ja sakta.")
        return None

    monkeypatch.setattr("coachingdesk.api.routes.staff.create_staff_invite", _fake_invite)
    monkeypatch.setattr("coachingdesk.api.routes.staff.update_staff_member", _fake_update)
    monkeypatch.setattr("coachingdesk.api.routes.staff.delete_staff_member", _fake_delete)

    res_create = client.post(
        "/v1/staff",
        headers=headers,
        json={
            "full_name": "rohan verma",
            "email": "rohan@apex.in",
            "assigned_batch_ids": [str(batch_id)],
        },
    )
    assert res_create.status_code == 201
    assert res_create.json()["member"]["assigned_batch_ids"] == [str(batch_id)]

    res_patch = client.patch(
        f"/v1/staff/{staff_id}",
        headers=headers,
        json={"full_name": "rohan k verma", "assigned_batch_ids": []},
    )
    assert res_patch.status_code == 200
    assert res_patch.json()["member"]["full_name"] == "Rohan K Verma"
    assert res_patch.json()["member"]["assigned_batch_ids"] == []

    res_owner_del = client.delete(
        "/v1/staff/00000000-0000-0000-0000-000000000001",
        headers=headers,
    )
    assert res_owner_del.status_code == 422

    res_del = client.delete(f"/v1/staff/{staff_id}", headers=headers)
    assert res_del.status_code == 204


def test_batch_and_student_edit_and_delete_routes(monkeypatch) -> None:  # noqa: ANN001
    client, user_id, inst_id = _make_client(monkeypatch=monkeypatch)
    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}
    batch_id = uuid4()
    student_id = uuid4()

    async def _fake_update_batch(session, **kwargs):  # noqa: ANN003, ANN202
        return BatchRecord(
            id=kwargs["batch_id"],
            institute_id=kwargs["institute_id"],
            name=kwargs["name"] or "Morning Batch",
            subject=kwargs["subject"] or "Physics",
            schedule_text=kwargs["schedule_text"] or "4 PM",
            teacher_user_id=None,
            teacher_name="",
            student_count=5,
            monthly_fee=kwargs["monthly_fee"],
        )

    async def _fake_delete_batch(session, **kwargs):  # noqa: ANN003, ANN202
        return None

    async def _fake_update_student(session, **kwargs):  # noqa: ANN003, ANN202
        return StudentRecord(
            id=kwargs["student_id"],
            institute_id=kwargs["institute_id"],
            full_name="Aarav Sharma",
            phone_e164="+919988776655",
            parent_name="Rajesh Sharma",
            parent_phone_e164="+919988776600",
            roll_number="A-12",
            batch_ids=kwargs["batch_ids"] or [],
            login_pin="4829",
        )

    async def _fake_delete_student(session, **kwargs):  # noqa: ANN003, ANN202
        return None

    monkeypatch.setattr("coachingdesk.api.routes.batches.update_batch", _fake_update_batch)
    monkeypatch.setattr("coachingdesk.api.routes.batches.delete_batch", _fake_delete_batch)
    monkeypatch.setattr("coachingdesk.api.routes.students.update_student", _fake_update_student)
    monkeypatch.setattr("coachingdesk.api.routes.students.delete_student", _fake_delete_student)

    res_batch_patch = client.patch(
        f"/v1/batches/{batch_id}",
        headers=headers,
        json={"name": "Class 12 Physics Updated", "monthly_fee": 1500},
    )
    assert res_batch_patch.status_code == 200
    assert res_batch_patch.json()["batch"]["monthly_fee"] == 1500

    res_batch_del = client.delete(f"/v1/batches/{batch_id}", headers=headers)
    assert res_batch_del.status_code == 204

    res_stu_patch = client.patch(
        f"/v1/students/{student_id}",
        headers=headers,
        json={"full_name": "aarav sharma", "batch_ids": [str(batch_id)]},
    )
    assert res_stu_patch.status_code == 200
    assert res_stu_patch.json()["student"]["full_name"] == "Aarav Sharma"

    res_stu_del = client.delete(f"/v1/students/{student_id}", headers=headers)
    assert res_stu_del.status_code == 204


def test_staff_direct_pin_login_and_admin_provisioning(monkeypatch) -> None:  # noqa: ANN001
    from pydantic import SecretStr

    from coachingdesk.core.security import verify_supabase_jwt
    from coachingdesk.db.operations_repo import StaffPinAuthRecord

    sql_008 = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "008_staff_pin_and_direct_login.sql"
    ).read_text(encoding="utf-8")
    assert "login_pin" in sql_008
    assert "phone_e164" in sql_008

    client, user_id, inst_id = _make_client(monkeypatch=monkeypatch)
    provisioned_uid = uuid4()

    async def _fake_authenticate_staff(session, *, phone_raw, pin):  # noqa: ANN001, ANN202
        return StaffPinAuthRecord(
            user_id=provisioned_uid,
            full_name="Rohan Verma",
            email="rohan@apex.in",
            phone_e164="+919988776611",
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.auth.authenticate_staff_by_pin",
        _fake_authenticate_staff,
    )

    login_res = client.post(
        "/v1/auth/staff-pin-login",
        json={"phone": "9988776611", "pin": "4829"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["staff"]["email"] == "rohan@apex.in"
    verified = verify_supabase_jwt(body["access_token"], client.app.state.settings)
    assert verified.user_id == provisioned_uid
    assert verified.email == "rohan@apex.in"

    # Simulate Admin API provisioning when adding staff
    client.app.state.settings.supabase_service_role_key = SecretStr("service-role-secret")
    token = _issue_token(user_id)
    headers = {"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)}

    async def _fake_provision(**kwargs):  # noqa: ANN003, ANN202
        return provisioned_uid

    async def _fake_create_staff(session, **kwargs):  # noqa: ANN003, ANN202
        return StaffMemberRecord(
            id=uuid4(),
            user_id=kwargs["auth_user_id"],
            full_name="Rohan Verma",
            email=kwargs["email"],
            phone_e164="+919988776611",
            role=kwargs["role"],
            status="active",
            assigned_batch_ids=[],
            login_pin="4829",
            auth_ready=bool(kwargs["auth_user_id"]),
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.staff.provision_supabase_auth_user",
        _fake_provision,
    )
    monkeypatch.setattr("coachingdesk.api.routes.staff.create_staff_invite", _fake_create_staff)

    res_staff = client.post(
        "/v1/staff",
        headers=headers,
        json={
            "full_name": "Rohan Verma",
            "email": "rohan@apex.in",
            "phone": "9988776611",
            "temporary_password": "Teach@4829",
        },
    )
    assert res_staff.status_code == 201
    member = res_staff.json()["member"]
    assert member["auth_ready"] is True
    assert member["login_pin"] == "4829"
    assert member["user_id"] == str(provisioned_uid)
