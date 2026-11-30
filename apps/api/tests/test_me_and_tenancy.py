"""Tests for GET /v1/me, institute isolation dependency, and RLS migration rules."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Annotated
from uuid import UUID, uuid4

import jwt
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from coachingdesk.api.deps import InstituteContext, get_db_session, get_institute_context
from coachingdesk.core.config import Settings
from coachingdesk.db.models import Institute, InstituteMembership
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


class _FakeResult:
    def __init__(self, rows: list[SimpleNamespace]) -> None:
        self._rows = rows

    def all(self) -> list[SimpleNamespace]:
        return self._rows

    def one_or_none(self) -> SimpleNamespace | None:
        return self._rows[0] if self._rows else None

    def scalars(self) -> _FakeResult:
        return self


class _FakeSession:
    """In-memory async session stub that records RLS set_config calls."""

    def __init__(self, memberships: list[dict[str, object]]) -> None:
        self.memberships = memberships
        self.rls_calls: list[tuple[str, str]] = []
        self._pending: list[object] = []
        self._institutes_by_id: dict[UUID, Institute] = {
            item["institute_id"]: Institute(
                id=item["institute_id"],
                name=item["institute_name"],
                slug=item["institute_slug"],
                is_active=bool(item.get("is_active", True)),
                created_at=datetime.now(UTC),
                updated_at=datetime.now(UTC),
            )
            for item in memberships
        }

    def add(self, obj: object) -> None:
        self._pending.append(obj)

    async def flush(self) -> None:
        for obj in self._pending:
            if isinstance(obj, Institute):
                if any(inst.slug == obj.slug for inst in self._institutes_by_id.values()):
                    raise IntegrityError("duplicate slug", params=None, orig=Exception("unique"))
                self._institutes_by_id[obj.id] = obj
            elif isinstance(obj, InstituteMembership):
                inst = self._institutes_by_id[obj.institute_id]
                self.memberships.append(
                    {
                        "user_id": obj.user_id,
                        "institute_id": obj.institute_id,
                        "institute_name": inst.name,
                        "institute_slug": inst.slug,
                        "role": obj.role,
                        "is_active": obj.is_active,
                    }
                )
        self._pending.clear()

    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        sql_text = str(stmt)
        if "set_config('app.user_id'" in sql_text and params:
            self.rls_calls.append(("app.user_id", str(params["user_id"])))
            return _FakeResult([])
        if "set_config('app.institute_id'" in sql_text and params:
            self.rls_calls.append(("app.institute_id", str(params["institute_id"])))
            return _FakeResult([])
        if "set_config('app.user_email'" in sql_text or "set_config('app.user_phone'" in sql_text:
            return _FakeResult([])
        if "FROM staff_invites" in sql_text:
            return _FakeResult([])

        user_id = self._last_rls_value("app.user_id")
        compiled = stmt.compile()
        bound_values = list(compiled.params.values())
        where_clause = sql_text.split("WHERE", 1)[1] if "WHERE" in sql_text else ""

        matched_rows: list[SimpleNamespace] = []
        for item in self.memberships:
            if str(item["user_id"]) != user_id:
                continue
            if not item.get("is_active", True):
                continue
            # When querying a single institute, its UUID appears in bound params.
            if (
                "institute_memberships.institute_id =" in where_clause
                and item["institute_id"] not in bound_values
            ):
                continue
            matched_rows.append(
                SimpleNamespace(
                    id=item["institute_id"],
                    name=item["institute_name"],
                    slug=item["institute_slug"],
                    role=item["role"],
                )
            )
        return _FakeResult(matched_rows)

    def _last_rls_value(self, key: str) -> str | None:
        for setting_key, setting_val in reversed(self.rls_calls):
            if setting_key == key:
                return setting_val
        return None


def _issue_token(user_id: UUID, email: str = "owner@apex.in") -> str:
    return jwt.encode(
        {
            "sub": str(user_id),
            "aud": "authenticated",
            "iss": f"{TEST_SUPABASE_URL}/auth/v1",
            "email": email,
            "role": "authenticated",
            "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
        },
        TEST_SECRET,
        algorithm="HS256",
    )


def _create_client_with_fake_db(
    memberships: list[dict[str, object]],
) -> tuple[TestClient, _FakeSession]:
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)
    fake_session = _FakeSession(memberships)

    async def _override_db_session():  # noqa: ANN202
        yield fake_session

    app.dependency_overrides[get_db_session] = _override_db_session

    @app.get("/_test/institute-only")
    def institute_only(
        ctx: Annotated[InstituteContext, Depends(get_institute_context)],
    ) -> dict[str, str]:
        return {
            "institute_id": str(ctx.institute_id),
            "institute_name": ctx.institute_name,
            "role": ctx.role,
        }

    return TestClient(app), fake_session


def test_me_requires_authentication() -> None:
    client, _ = _create_client_with_fake_db([])
    response = client.get("/v1/me")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_me_returns_user_and_active_memberships() -> None:
    user_id = uuid4()
    institute_id = uuid4()
    client, fake_session = _create_client_with_fake_db(
        [
            {
                "user_id": user_id,
                "institute_id": institute_id,
                "institute_name": "Apex Classes",
                "institute_slug": "apex-classes",
                "role": "owner",
                "is_active": True,
            },
            {
                "user_id": uuid4(),
                "institute_id": uuid4(),
                "institute_name": "Other Academy",
                "institute_slug": "other-academy",
                "role": "admin",
                "is_active": True,
            },
        ]
    )
    token = _issue_token(user_id, email="founder@apex.in")

    response = client.get("/v1/me", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == {
        "user": {"id": str(user_id), "email": "founder@apex.in"},
        "memberships": [
            {
                "institute_id": str(institute_id),
                "institute_name": "Apex Classes",
                "institute_slug": "apex-classes",
                "role": "owner",
            }
        ],
    }
    assert ("app.user_id", str(user_id)) in fake_session.rls_calls


def test_me_returns_empty_memberships_when_user_has_none() -> None:
    user_id = uuid4()
    client, _ = _create_client_with_fake_db([])
    token = _issue_token(user_id, email="newuser@apex.in")

    response = client.get("/v1/me", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == {
        "user": {"id": str(user_id), "email": "newuser@apex.in"},
        "memberships": [],
    }


def test_institute_context_missing_header_returns_400() -> None:
    user_id = uuid4()
    client, _ = _create_client_with_fake_db([])
    token = _issue_token(user_id)

    response = client.get(
        "/_test/institute-only",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "bad_request"


def test_institute_context_invalid_uuid_returns_400() -> None:
    user_id = uuid4()
    client, _ = _create_client_with_fake_db([])
    token = _issue_token(user_id)

    response = client.get(
        "/_test/institute-only",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": "not-a-uuid",
        },
    )

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "bad_request"


def test_institute_context_blocks_non_member_with_403() -> None:
    user_id = uuid4()
    other_institute_id = uuid4()
    client, fake_session = _create_client_with_fake_db(
        [
            {
                "user_id": user_id,
                "institute_id": uuid4(),
                "institute_name": "My Institute",
                "institute_slug": "my-institute",
                "role": "owner",
                "is_active": True,
            }
        ]
    )
    token = _issue_token(user_id)

    response = client.get(
        "/_test/institute-only",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": str(other_institute_id),
        },
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"
    assert all(key != "app.institute_id" for key, _ in fake_session.rls_calls)


def test_institute_context_allows_member_and_sets_rls() -> None:
    user_id = uuid4()
    institute_id = uuid4()
    client, fake_session = _create_client_with_fake_db(
        [
            {
                "user_id": user_id,
                "institute_id": institute_id,
                "institute_name": "Sankalp Academy",
                "institute_slug": "sankalp-academy",
                "role": "faculty",
                "is_active": True,
            }
        ]
    )
    token = _issue_token(user_id)

    response = client.get(
        "/_test/institute-only",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Institute-Id": str(institute_id),
        },
    )

    assert response.status_code == 200
    assert response.json() == {
        "institute_id": str(institute_id),
        "institute_name": "Sankalp Academy",
        "role": "faculty",
    }
    assert ("app.user_id", str(user_id)) in fake_session.rls_calls
    assert ("app.institute_id", str(institute_id)) in fake_session.rls_calls


def test_migration_sql_enforces_rls_and_roles() -> None:
    migration_path = (
        Path(__file__).resolve().parents[1] / "migrations" / "001_institutes_and_memberships.sql"
    )
    sql = migration_path.read_text(encoding="utf-8")

    assert "ALTER TABLE institutes ENABLE ROW LEVEL SECURITY;" in sql
    assert "ALTER TABLE institutes FORCE ROW LEVEL SECURITY;" in sql
    assert "ALTER TABLE institute_memberships ENABLE ROW LEVEL SECURITY;" in sql
    assert "ALTER TABLE institute_memberships FORCE ROW LEVEL SECURITY;" in sql
    assert "CREATE POLICY institutes_insert_policy" in sql
    assert "CREATE POLICY institute_memberships_insert_policy" in sql
    for role in ("'owner'", "'admin'", "'faculty'", "'counselor'", "'front_desk'"):
        assert role in sql


def test_create_institute_assigns_creator_as_owner_and_shows_in_me() -> None:
    user_id = uuid4()
    client, fake_session = _create_client_with_fake_db([])
    token = _issue_token(user_id, email="director@vidya.in")

    create_resp = client.post(
        "/v1/institutes",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "Vidya Coaching Hub"},
    )

    assert create_resp.status_code == 201
    created = create_resp.json()["institute"]
    assert created["institute_name"] == "Vidya Coaching Hub"
    assert created["institute_slug"] == "vidya-coaching-hub"
    assert created["role"] == "owner"
    assert ("app.user_id", str(user_id)) in fake_session.rls_calls

    me_resp = client.get("/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert me_resp.status_code == 200
    assert me_resp.json()["memberships"] == [created]


def test_create_institute_rejects_duplicate_slug_with_409() -> None:
    user_id = uuid4()
    client, _ = _create_client_with_fake_db(
        [
            {
                "user_id": uuid4(),
                "institute_id": uuid4(),
                "institute_name": "Apex Classes",
                "institute_slug": "apex-classes",
                "role": "owner",
                "is_active": True,
            }
        ]
    )
    token = _issue_token(user_id)

    resp = client.post(
        "/v1/institutes",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "Apex Classes", "slug": "apex-classes"},
    )

    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "conflict"


def test_create_institute_rejects_invalid_slug_with_422() -> None:
    user_id = uuid4()
    client, _ = _create_client_with_fake_db([])
    token = _issue_token(user_id)

    resp = client.post(
        "/v1/institutes",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "Apex Classes", "slug": "Invalid Slug!"},
    )

    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"
