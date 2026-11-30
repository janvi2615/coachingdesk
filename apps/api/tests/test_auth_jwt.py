"""Tests for Supabase JWT verification (HS256 and JWKS asymmetric tokens)."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Annotated
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import Depends
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_current_user
from coachingdesk.core.config import Settings
from coachingdesk.core.security import AuthenticatedUser
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _make_auth_test_app(
    *,
    supabase_url: str | None = TEST_SUPABASE_URL,
    jwt_secret: str | None = TEST_SECRET,
    jwk_client: object | None = None,
) -> TestClient:
    settings = Settings(
        _env_file=None,
        supabase_url=supabase_url,
        supabase_jwt_secret=jwt_secret,
    )
    app = create_app(settings)
    app.state.jwk_client = jwk_client

    @app.get("/_test/whoami")
    def whoami(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    ) -> dict[str, str | None]:
        return {
            "user_id": str(user.user_id),
            "email": user.email,
            "role": user.role,
        }

    return TestClient(app)


def _hs256_token(
    *,
    user_id: str,
    secret: str = TEST_SECRET,
    issuer: str = f"{TEST_SUPABASE_URL}/auth/v1",
    audience: str = "authenticated",
    expires_delta: timedelta = timedelta(minutes=15),
    email: str | None = "owner@institute.in",
) -> str:
    now = datetime.now(UTC)
    payload: dict[str, object] = {
        "sub": user_id,
        "aud": audience,
        "iss": issuer,
        "role": "authenticated",
        "exp": int((now + expires_delta).timestamp()),
    }
    if email is not None:
        payload["email"] = email
    return jwt.encode(payload, secret, algorithm="HS256")


def test_missing_authorization_header_returns_401() -> None:
    client = _make_auth_test_app()
    response = client.get("/_test/whoami")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_malformed_token_returns_401() -> None:
    client = _make_auth_test_app()
    response = client.get("/_test/whoami", headers={"Authorization": "Bearer not-a-jwt"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_hs256_valid_token_authenticates_user() -> None:
    user_id = str(uuid4())
    client = _make_auth_test_app()
    token = _hs256_token(user_id=user_id)

    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == {
        "user_id": user_id,
        "email": "owner@institute.in",
        "role": "authenticated",
    }


def test_hs256_expired_token_returns_401() -> None:
    client = _make_auth_test_app()
    token = _hs256_token(user_id=str(uuid4()), expires_delta=timedelta(minutes=-5))

    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_hs256_wrong_secret_returns_401() -> None:
    client = _make_auth_test_app()
    token = _hs256_token(user_id=str(uuid4()), secret="wrong-secret-key-that-is-32-bytes")

    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_alg_none_token_rejected_with_401() -> None:
    client = _make_auth_test_app()
    token = jwt.encode(
        {
            "sub": str(uuid4()),
            "aud": "authenticated",
            "iss": f"{TEST_SUPABASE_URL}/auth/v1",
            "exp": int((datetime.now(UTC) + timedelta(minutes=10)).timestamp()),
        },
        key="",
        algorithm="none",
    )

    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_jwks_es256_valid_token_authenticates_user() -> None:
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()
    stub_jwk_client = SimpleNamespace(
        get_signing_key_from_jwt=lambda _token: SimpleNamespace(key=public_key),
    )

    user_id = str(uuid4())
    token = jwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "iss": f"{TEST_SUPABASE_URL}/auth/v1",
            "email": "faculty@institute.in",
            "role": "authenticated",
            "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
        },
        private_key,
        algorithm="ES256",
        headers={"kid": "test-key-1"},
    )

    client = _make_auth_test_app(jwt_secret=None, jwk_client=stub_jwk_client)
    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == {
        "user_id": user_id,
        "email": "faculty@institute.in",
        "role": "authenticated",
    }


def test_jwks_wrong_issuer_returns_401() -> None:
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()
    stub_jwk_client = SimpleNamespace(
        get_signing_key_from_jwt=lambda _token: SimpleNamespace(key=public_key),
    )

    token = jwt.encode(
        {
            "sub": str(uuid4()),
            "aud": "authenticated",
            "iss": "https://other-project.supabase.co/auth/v1",
            "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
        },
        private_key,
        algorithm="ES256",
    )

    client = _make_auth_test_app(jwt_secret=None, jwk_client=stub_jwk_client)
    response = client.get("/_test/whoami", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"
