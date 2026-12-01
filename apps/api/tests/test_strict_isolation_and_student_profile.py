"""Tests for strict tenant RLS isolation, upgraded AI paper generation, and student profile."""

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
import pytest
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.core.security import create_student_access_token, verify_supabase_jwt
from coachingdesk.db.operations_repo import (
    NotFoundError,
    StudentRecord,
    _ensure_batch_exists,
    authenticate_staff_by_pin,
    authenticate_student_by_pin,
    extract_last10_digits,
    list_batches,
)
from coachingdesk.db.session import ensure_runtime_schema_updates
from coachingdesk.main import create_app
from coachingdesk.services.ai_papers import (
    _normalize_gemini_questions,
    build_smart_template_paper,
    generate_practice_paper,
)

TEST_SECRET = "strict-isolation-test-secret-at-least-32-bytes"


class _StubSession:
    def __init__(self) -> None:
        self.rls_calls: list[tuple[str, str]] = []

    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        _ = stmt
        if params:
            for key in ("user_id", "institute_id", "student_id", "user_phone"):
                if key in params:
                    self.rls_calls.append((f"app.{key}", str(params[key])))
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
            scalar_one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def test_007_strict_rls_migration_covers_all_tables_and_course_column() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1] / "migrations" / "007_strict_rls_isolation.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")
    assert "ADD COLUMN IF NOT EXISTS course TEXT" in sql
    for table_name in (
        "institutes",
        "institute_memberships",
        "staff_invites",
        "batches",
        "students",
        "batch_enrollments",
        "attendance_records",
        "tests",
        "test_marks",
        "study_materials",
        "institute_fee_settings",
        "student_fees",
        "ai_practice_papers",
    ):
        assert f"ALTER TABLE {table_name} FORCE ROW LEVEL SECURITY;" in sql

    assert "study_materials_tenant_policy" in sql
    assert "study_materials.batch_id IS NULL" in sql
    assert "ai_practice_papers_tenant_policy" in sql
    assert "ai_practice_papers.batch_id IS NULL" in sql
    assert "app.student_id" in sql


def test_student_jwt_embeds_and_binds_institute_and_student_ids(monkeypatch) -> None:
    inst_a = uuid4()
    stu_a = uuid4()
    settings = Settings(
        _env_file=None,
        supabase_url="https://example.supabase.co",
        student_auth_secret=TEST_SECRET,
    )
    token = create_student_access_token(
        student_id=stu_a,
        phone_e164="+919876543210",
        settings=settings,
        institute_id=inst_a,
    )
    verified = verify_supabase_jwt(token, settings)
    assert verified.user_id == stu_a
    assert verified.student_id == stu_a
    assert verified.institute_id == inst_a
    assert verified.role == "student"

    stub_session = _StubSession()
    captured: dict[str, object] = {}

    async def _fake_overview(session, *, user_id, phone_e164, institute_id=None, student_id=None):  # noqa: ANN001, ANN202
        captured["user_id"] = user_id
        captured["phone_e164"] = phone_e164
        captured["institute_id"] = institute_id
        captured["student_id"] = student_id
        return {
            "student_id": str(stu_a),
            "institute_id": str(inst_a),
            "institute_name": "Alpha Coaching",
            "student_name": "Riya Verma",
            "phone_e164": phone_e164,
            "roll_number": "A-12",
            "course": "Class 12 PCM",
            "parent_name": "Suresh Verma",
            "parent_phone_e164": "+919811223344",
            "login_pin": "4321",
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
            "fees": [],
            "practice_papers": [],
        }

    monkeypatch.setattr(
        "coachingdesk.api.routes.student_portal.get_student_overview",
        _fake_overview,
    )
    from coachingdesk.api.deps import get_db_session

    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield stub_session

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    resp = client.get("/v1/student/overview", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["institute_id"] == str(inst_a)
    assert body["institute_name"] == "Alpha Coaching"
    assert body["course"] == "Class 12 PCM"
    assert body["roll_number"] == "A-12"
    assert body["login_pin"] == "4321"
    assert captured["institute_id"] == inst_a
    assert captured["student_id"] == stu_a
    assert ("app.institute_id", str(inst_a)) in stub_session.rls_calls
    assert ("app.student_id", str(stu_a)) in stub_session.rls_calls


def test_ai_paper_validator_rejects_placeholders_and_duplicates() -> None:
    with pytest.raises(ValueError, match="placeholder"):
        _normalize_gemini_questions(
            [
                {
                    "question_type": "mcq",
                    "prompt": "Identify the correct option for Ohm's Law (Set 1):",
                    "marks": 1,
                    "options": ["V = IR", "Option B", "V = I/R", "V = I + R"],
                    "correct_option_index": 0,
                    "answer_key": "V = IR",
                    "explanation": "Ohm's Law gives V = IR at constant temperature.",
                }
            ],
            requested_type="mcq",
            num_questions=1,
        )

    with pytest.raises(ValueError, match="duplicate"):
        _normalize_gemini_questions(
            [
                {
                    "question_type": "mcq",
                    "prompt": "What is the SI unit of electrical resistance?",
                    "marks": 1,
                    "options": ["Ohm", "Ohm", "Volt", "Ampere"],
                    "correct_option_index": 0,
                    "answer_key": "Ohm",
                    "explanation": "Resistance is measured in Ohm (Ω).",
                }
            ],
            requested_type="mcq",
            num_questions=1,
        )


def test_ai_smart_fallback_produces_coherent_unique_options() -> None:
    for subject in ("Physics", "Mathematics", "Chemistry", "History"):
        paper = build_smart_template_paper(
            class_level="Class 12",
            subject=subject,
            topic="Core Revision",
            num_questions=6,
            question_type="mixed",
            difficulty="medium",
        )
        assert len(paper.questions) == 6
        for q in paper.questions:
            assert "option a" not in q.prompt.lower()
            assert "(set " not in q.prompt.lower()
            if q.question_type == "mcq":
                assert len(q.options) == 4
                assert len({opt.lower() for opt in q.options}) == 4
                assert q.correct_option_index in (0, 1, 2, 3)


def test_generate_practice_paper_retries_gemini_on_invalid_first_attempt(monkeypatch) -> None:
    calls = {"count": 0}

    def _fake_gemini(api_key: str, prompt: str) -> dict[str, object]:
        calls["count"] += 1
        if calls["count"] == 1:
            return {
                "title": "Bad Paper",
                "questions": [
                    {
                        "question_type": "mcq",
                        "prompt": "Dummy placeholder question?",
                        "marks": 1,
                        "options": ["Option A", "Option B", "Option C", "Option D"],
                        "correct_option_index": 0,
                        "answer_key": "Option A",
                        "explanation": "Short.",
                    }
                ],
            }
        return {
            "title": "Class 12 Physics: Current Electricity",
            "questions": [
                {
                    "question_type": "mcq",
                    "prompt": "What is the SI unit of electric current in a conductor?",
                    "marks": 1,
                    "options": ["Ampere", "Coulomb", "Volt", "Ohm"],
                    "correct_option_index": 0,
                    "answer_key": "(A) Ampere",
                    "explanation": "Electric current I = Q / t is measured in Ampere (C/s).",
                }
            ],
        }

    monkeypatch.setattr("coachingdesk.services.ai_papers._call_gemini_sync", _fake_gemini)
    settings = Settings(_env_file=None, gemini_api_key="real-looking-gemini-test-key-123456")
    paper = asyncio.run(
        generate_practice_paper(
            settings=settings,
            class_level="Class 12",
            subject="Physics",
            topic="Current Electricity",
            num_questions=1,
            question_type="mcq",
            difficulty="easy",
        )
    )
    assert calls["count"] == 2
    assert paper.generator_source == "gemini"
    assert paper.questions[0].options == ["Ampere", "Coulomb", "Volt", "Ohm"]


def test_student_crud_accepts_course_and_returns_attendance_stats(monkeypatch) -> None:
    inst_id = uuid4()
    owner_id = uuid4()
    student_id = uuid4()

    async def _fake_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        return type(
            "Mem",
            (),
            {
                "institute_id": inst_id,
                "institute_name": "Apex Institute",
                "institute_slug": "apex",
                "role": "owner",
            },
        )()

    async def _fake_list_students(session, institute_id):  # noqa: ANN001, ANN202
        return [
            StudentRecord(
                id=student_id,
                institute_id=inst_id,
                full_name="Kabir Khan",
                phone_e164="+919800001122",
                parent_name="Imran Khan",
                parent_phone_e164="+919800001123",
                roll_number="B-09",
                course="JEE 2027",
                batch_ids=[],
                login_pin="5678",
                attendance_percentage=85,
                attendance_present=17,
                attendance_total=20,
            )
        ]

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_membership)
    monkeypatch.setattr("coachingdesk.api.routes.students.list_students", _fake_list_students)

    settings = Settings(
        _env_file=None,
        supabase_url="https://example.supabase.co",
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)
    from coachingdesk.api.deps import get_db_session

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    token = jwt.encode(
        {
            "sub": str(owner_id),
            "aud": "authenticated",
            "iss": "https://example.supabase.co/auth/v1",
            "email": "owner@apex.in",
            "role": "authenticated",
            "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
        },
        TEST_SECRET,
        algorithm="HS256",
    )
    resp = client.get(
        "/v1/students",
        headers={"Authorization": f"Bearer {token}", "X-Institute-Id": str(inst_id)},
    )
    assert resp.status_code == 200
    stu = resp.json()["students"][0]
    assert stu["course"] == "JEE 2027"
    assert stu["attendance_percentage"] == 85
    assert stu["attendance_present"] == 17
    assert stu["attendance_total"] == 20
    assert UUID(stu["institute_id"]) == inst_id
    assert ensure_runtime_schema_updates is not None


def test_009_pin_login_rpc_migration_has_security_definer_and_last10_norm() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "009_pin_login_rpc_and_phone_norm.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")
    assert "DROP FUNCTION IF EXISTS verify_student_pin_login(TEXT, TEXT);" in sql
    assert "DROP FUNCTION IF EXISTS verify_staff_pin_login(TEXT, TEXT);" in sql
    assert "CREATE OR REPLACE FUNCTION verify_student_pin_login" in sql
    assert "CREATE OR REPLACE FUNCTION verify_staff_pin_login" in sql
    assert "SECURITY DEFINER" in sql
    assert "right(v_digits, 10)" in sql
    assert "GRANT EXECUTE ON FUNCTION verify_student_pin_login(TEXT, TEXT) TO anon" in sql
    assert "GRANT EXECUTE ON FUNCTION verify_staff_pin_login(TEXT, TEXT) TO authenticated" in sql


def test_extract_last10_digits_matches_all_indian_phone_formats() -> None:
    for raw in ("9352954012", "+919352954012", "+91 9352954012", "09352954012", "+91-93529-54012"):
        assert extract_last10_digits(raw) == "9352954012"


def test_postgres_rpc_pin_verification_for_student_and_staff() -> None:
    inst_id = uuid4()
    stu_id = uuid4()
    staff_uid = uuid4()

    class _FakePgDialect:
        name = "postgresql"

    class _FakePgBind:
        dialect = _FakePgDialect()

    class _FakeRpcResult:
        def __init__(self, row) -> None:  # noqa: ANN001
            self._row = row

        def first(self):  # noqa: ANN201
            return self._row

    class _FakePgSession:
        bind = _FakePgBind()

        def __init__(self) -> None:
            self.queries: list[tuple[str, dict[str, object] | None]] = []

        async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
            sql = str(stmt)
            self.queries.append((sql, params))
            if "verify_student_pin_login" in sql:
                row = type(
                    "Row",
                    (),
                    {
                        "id": stu_id,
                        "institute_id": inst_id,
                        "full_name": "aarav sharma",
                        "phone_e164": "+919352954012",
                        "parent_name": "rajesh sharma",
                        "parent_phone_e164": "+919876500000",
                        "roll_number": "A-12",
                        "course": "Class 12",
                        "login_pin": "4829",
                    },
                )()
                return _FakeRpcResult(row)
            if "verify_staff_pin_login" in sql:
                row = type(
                    "Row",
                    (),
                    {
                        "user_id": staff_uid,
                        "full_name": "rohan verma",
                        "email": "rohan@apex.in",
                        "phone_e164": "+919352954012",
                    },
                )()
                return _FakeRpcResult(row)
            return _FakeRpcResult(None)

    pg_session = _FakePgSession()
    stu = asyncio.run(
        authenticate_student_by_pin(
            pg_session,  # type: ignore[arg-type]
            phone_raw="+91 93529 54012",
            pin="4829",
        )
    )
    assert stu.id == stu_id
    assert stu.institute_id == inst_id
    assert stu.full_name == "Aarav Sharma"

    staff = asyncio.run(
        authenticate_staff_by_pin(
            pg_session,  # type: ignore[arg-type]
            phone_raw="09352954012",
            pin="4829",
        )
    )
    assert staff.user_id == staff_uid
    assert staff.full_name == "Rohan Verma"
    assert staff.email == "rohan@apex.in"


def test_teacher_mode_and_faculty_role_pass_strict_teacher_user_id_filter(monkeypatch) -> None:
    inst_id = uuid4()
    faculty_uid = uuid4()
    owner_uid = uuid4()
    batch_id = uuid4()

    def _issue(uid: UUID) -> str:
        return jwt.encode(
            {
                "sub": str(uid),
                "aud": "authenticated",
                "iss": "https://example.supabase.co/auth/v1",
                "email": "staff@apex.in",
                "role": "authenticated",
                "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
            },
            TEST_SECRET,
            algorithm="HS256",
        )

    role_by_user = {faculty_uid: "faculty", owner_uid: "owner"}

    async def _fake_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        if institute_id != inst_id or user_id not in role_by_user:
            return None
        return SimpleNamespace(
            institute_id=inst_id,
            institute_name="Apex Coaching",
            institute_slug="apex-coaching",
            role=role_by_user[user_id],
        )

    class _NoopDbSession:
        async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
            _ = stmt, params
            return SimpleNamespace(all=lambda: [], scalar_one_or_none=lambda: None)

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_membership)

    captured_calls: list[tuple[str, UUID | None]] = []

    async def _fake_list_batches(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("batches", teacher_user_id))
        return []

    async def _fake_list_students(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("students", teacher_user_id))
        return []

    async def _fake_get_attendance(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("attendance", teacher_user_id))
        return []

    async def _fake_list_tests(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("tests", teacher_user_id))
        return []

    async def _fake_list_materials(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("materials", teacher_user_id))
        return []

    async def _fake_list_ai_papers(*args, teacher_user_id=None, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        _ = args, kwargs
        captured_calls.append(("ai_papers", teacher_user_id))
        return []

    monkeypatch.setattr("coachingdesk.api.routes.batches.list_batches", _fake_list_batches)
    monkeypatch.setattr("coachingdesk.api.routes.students.list_students", _fake_list_students)
    monkeypatch.setattr(
        "coachingdesk.api.routes.attendance.get_batch_attendance", _fake_get_attendance
    )
    monkeypatch.setattr("coachingdesk.api.routes.academics.list_batch_tests", _fake_list_tests)
    monkeypatch.setattr(
        "coachingdesk.api.routes.academics.list_batch_materials", _fake_list_materials
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.ai_papers.list_batch_ai_papers", _fake_list_ai_papers
    )

    app = create_app(
        Settings(
            _env_file=None,
            supabase_url="https://example.supabase.co",
            supabase_jwt_secret=TEST_SECRET,
        )
    )

    async def _override_db():  # noqa: ANN202
        yield _NoopDbSession()

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    # 1) Faculty user ALWAYS triggers teacher_user_id == faculty_uid (no X-Teacher-Mode needed)
    faculty_headers = {
        "Authorization": f"Bearer {_issue(faculty_uid)}",
        "X-Institute-Id": str(inst_id),
    }
    for path in (
        "/v1/batches",
        "/v1/students",
        f"/v1/batches/{batch_id}/attendance",
        f"/v1/batches/{batch_id}/tests",
        f"/v1/batches/{batch_id}/materials",
        f"/v1/batches/{batch_id}/ai-papers",
    ):
        resp = client.get(path, headers=faculty_headers)
        assert resp.status_code == 200
    assert captured_calls == [
        ("batches", faculty_uid),
        ("students", faculty_uid),
        ("attendance", faculty_uid),
        ("tests", faculty_uid),
        ("materials", faculty_uid),
        ("ai_papers", faculty_uid),
    ]

    # 2) Owner WITHOUT X-Teacher-Mode gets unfiltered owner access (teacher_user_id=None)
    captured_calls.clear()
    owner_headers = {
        "Authorization": f"Bearer {_issue(owner_uid)}",
        "X-Institute-Id": str(inst_id),
    }
    assert client.get("/v1/batches", headers=owner_headers).status_code == 200
    assert captured_calls == [("batches", None)]

    # 3) Owner WITH X-Teacher-Mode: true is strictly scoped to teacher_user_id == owner_uid
    captured_calls.clear()
    owner_teacher_headers = {**owner_headers, "X-Teacher-Mode": "true"}
    assert client.get("/v1/batches", headers=owner_teacher_headers).status_code == 200
    assert client.get("/v1/students", headers=owner_teacher_headers).status_code == 200
    assert (
        client.get(f"/v1/batches/{batch_id}/ai-papers", headers=owner_teacher_headers).status_code
        == 200
    )
    assert captured_calls == [
        ("batches", owner_uid),
        ("students", owner_uid),
        ("ai_papers", owner_uid),
    ]


def test_list_batches_and_ensure_batch_exists_enforce_teacher_user_id_clause() -> None:
    inst_id = uuid4()
    teacher_uid = uuid4()
    batch_id = uuid4()
    seen_sql: list[str] = []

    class _CaptureSqlSession:
        async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
            _ = params
            seen_sql.append(str(stmt))
            return SimpleNamespace(all=lambda: [], scalar_one_or_none=lambda: None)

    session = _CaptureSqlSession()
    result = asyncio.run(
        list_batches(session, inst_id, teacher_user_id=teacher_uid)  # type: ignore[arg-type]
    )
    assert result == []
    assert "batches.teacher_user_id =" in seen_sql[-1]

    with pytest.raises(NotFoundError, match="Batch not found"):
        asyncio.run(
            _ensure_batch_exists(
                session, inst_id, batch_id, teacher_user_id=teacher_uid  # type: ignore[arg-type]
            )
        )
    assert "batches.teacher_user_id =" in seen_sql[-1]
