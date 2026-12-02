"""Supabase and Student Portal JWT creation and verification helpers."""

import secrets
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any
from uuid import UUID

import jwt
from fastapi import HTTPException, status
from jwt import PyJWKClient, PyJWKClientError, PyJWTError
from pydantic import BaseModel

from coachingdesk.core.config import Settings

ASYMMETRIC_ALGORITHMS = frozenset({"ES256", "RS256", "EdDSA"})
STUDENT_TOKEN_ISSUER = "coachingdesk-student"
STUDENT_TOKEN_AUDIENCE = "coachingdesk-student"
STAFF_TOKEN_ISSUER = "coachingdesk-staff"
STAFF_TOKEN_AUDIENCE = "coachingdesk-staff"
SUPER_ADMIN_TOKEN_ISSUER = "coachingdesk-super-admin"
SUPER_ADMIN_TOKEN_AUDIENCE = "coachingdesk-super-admin"
_FALLBACK_STUDENT_SECRET = secrets.token_urlsafe(48)


class AuthenticatedUser(BaseModel):
    """Identity extracted from a verified Supabase or Student Portal access token."""

    user_id: UUID
    email: str | None = None
    phone: str | None = None
    role: str | None = None
    full_name: str | None = None
    institute_id: UUID | None = None
    student_id: UUID | None = None


def get_student_signing_secret(settings: Settings) -> str:
    """Resolve the HMAC secret used to sign and verify Student Portal JWTs."""
    if settings.student_auth_secret is not None:
        secret = settings.student_auth_secret.get_secret_value().strip()
        if secret:
            return secret
    if settings.supabase_jwt_secret is not None:
        secret = settings.supabase_jwt_secret.get_secret_value().strip()
        if secret:
            return secret
    return _FALLBACK_STUDENT_SECRET


def create_student_access_token(
    *,
    student_id: UUID,
    phone_e164: str,
    settings: Settings,
    institute_id: UUID | None = None,
    expires_days: int = 30,
) -> str:
    """Issue a signed HS256 JWT for an authenticated student/parent session."""
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(student_id),
        "student_id": str(student_id),
        "phone": phone_e164,
        "role": "student",
        "iss": STUDENT_TOKEN_ISSUER,
        "aud": STUDENT_TOKEN_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=expires_days)).timestamp()),
    }
    if institute_id is not None:
        payload["institute_id"] = str(institute_id)
    return jwt.encode(payload, get_student_signing_secret(settings), algorithm="HS256")


def create_staff_access_token(
    *,
    user_id: UUID,
    email: str,
    phone_e164: str,
    full_name: str,
    settings: Settings,
    expires_days: int = 30,
) -> str:
    """Issue a signed HS256 JWT for a teacher/staff member signing in via Mobile + 4-digit PIN."""
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "email": email,
        "phone": phone_e164,
        "role": "authenticated",
        "user_metadata": {"full_name": full_name},
        "iss": STAFF_TOKEN_ISSUER,
        "aud": STAFF_TOKEN_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=expires_days)).timestamp()),
    }
    return jwt.encode(payload, get_student_signing_secret(settings), algorithm="HS256")


def create_super_admin_access_token(
    *,
    user_id: UUID,
    email: str,
    settings: Settings,
    expires_hours: int = 12,
) -> str:
    """Issue a signed 12-hour HS256 token after Super Admin mobile number verification."""
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "email": email,
        "role": "super_admin",
        "iss": SUPER_ADMIN_TOKEN_ISSUER,
        "aud": SUPER_ADMIN_TOKEN_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=expires_hours)).timestamp()),
    }
    return jwt.encode(payload, get_student_signing_secret(settings), algorithm="HS256")


def verify_super_admin_access_token(
    token: str,
    *,
    expected_user_id: UUID,
    settings: Settings,
) -> bool:
    """Verify the X-Super-Admin-Token header belongs to the signed-in Super Admin."""
    cleaned = token.strip()
    if not cleaned:
        return False
    try:
        payload = jwt.decode(
            cleaned,
            get_student_signing_secret(settings),
            algorithms=["HS256"],
            issuer=SUPER_ADMIN_TOKEN_ISSUER,
            audience=SUPER_ADMIN_TOKEN_AUDIENCE,
            options={"require": ["sub", "exp", "iss", "aud", "role"]},
        )
    except PyJWTError:
        return False
    return (
        payload.get("sub") == str(expected_user_id)
        and payload.get("role") == "super_admin"
    )


@lru_cache(maxsize=8)
def _cached_jwk_client(jwks_url: str, ttl_seconds: int) -> PyJWKClient:
    return PyJWKClient(jwks_url, cache_jwk_set=True, lifespan=ttl_seconds)


def _decode_with_jwks(
    token: str,
    alg: str,
    settings: Settings,
    jwk_client: PyJWKClient | None,
    decode_kwargs: dict[str, Any],
) -> dict[str, Any]:
    client = jwk_client
    if client is None:
        if not settings.supabase_jwks_url:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication is not configured",
            )
        client = _cached_jwk_client(settings.supabase_jwks_url, settings.jwks_cache_ttl_seconds)

    signing_key = client.get_signing_key_from_jwt(token)
    return jwt.decode(token, signing_key.key, algorithms=[alg], **decode_kwargs)


def _decode_with_secret(
    token: str,
    settings: Settings,
    decode_kwargs: dict[str, Any],
) -> dict[str, Any]:
    if settings.supabase_jwt_secret is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        )
    secret = settings.supabase_jwt_secret.get_secret_value()
    return jwt.decode(token, secret, algorithms=["HS256"], **decode_kwargs)


def _decode_student_token(token: str, settings: Settings) -> dict[str, Any]:
    secret = get_student_signing_secret(settings)
    payload = jwt.decode(
        token,
        secret,
        algorithms=["HS256"],
        audience=STUDENT_TOKEN_AUDIENCE,
        issuer=STUDENT_TOKEN_ISSUER,
        options={"require": ["exp", "sub", "phone"]},
    )
    if payload.get("role") != "student":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        )
    return payload


def _is_coachingdesk_token(token: str, *, issuer: str, audience: str) -> bool:
    try:
        claims = jwt.decode(
            token,
            options={
                "verify_signature": False,
                "verify_exp": False,
                "verify_aud": False,
                "verify_iss": False,
            },
        )
    except PyJWTError:
        return False
    return (
        isinstance(claims, dict)
        and claims.get("iss") == issuer
        and claims.get("aud") == audience
    )


def _decode_staff_token(token: str, settings: Settings) -> dict[str, Any]:
    secret = get_student_signing_secret(settings)
    payload = jwt.decode(
        token,
        secret,
        algorithms=["HS256"],
        audience=STAFF_TOKEN_AUDIENCE,
        issuer=STAFF_TOKEN_ISSUER,
        options={"require": ["exp", "sub"]},
    )
    if payload.get("role") == "student":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        )
    return payload


def verify_supabase_jwt(
    token: str,
    settings: Settings,
    jwk_client: PyJWKClient | None = None,
) -> AuthenticatedUser:
    """Verify a Supabase JWT or Student Portal JWT."""
    try:
        header = jwt.get_unverified_header(token)
    except PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        ) from exc

    alg = header.get("alg")
    decode_kwargs: dict[str, Any] = {
        "audience": settings.supabase_jwt_audience,
        "leeway": 30,
        "options": {"require": ["exp", "sub"]},
    }
    if settings.supabase_jwt_issuer:
        decode_kwargs["issuer"] = settings.supabase_jwt_issuer

    try:
        if alg == "HS256" and _is_coachingdesk_token(
            token, issuer=STUDENT_TOKEN_ISSUER, audience=STUDENT_TOKEN_AUDIENCE
        ):
            payload = _decode_student_token(token, settings)
        elif alg == "HS256" and _is_coachingdesk_token(
            token, issuer=STAFF_TOKEN_ISSUER, audience=STAFF_TOKEN_AUDIENCE
        ):
            payload = _decode_staff_token(token, settings)
        elif isinstance(alg, str) and alg in ASYMMETRIC_ALGORITHMS:
            payload = _decode_with_jwks(token, alg, settings, jwk_client, decode_kwargs)
        elif alg == "HS256":
            payload = _decode_with_secret(token, settings, decode_kwargs)
        else:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication token",
            )
    except HTTPException:
        raise
    except (PyJWKClientError, PyJWTError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
        ) from exc

    try:
        user_id = UUID(str(payload["sub"]))
    except (KeyError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        ) from exc

    raw_email = payload.get("email")
    raw_phone = payload.get("phone")
    raw_role = payload.get("role")
    user_meta = payload.get("user_metadata")
    raw_full_name: str | None = None
    if isinstance(user_meta, dict):
        meta_name = user_meta.get("full_name") or user_meta.get("name")
        if isinstance(meta_name, str) and meta_name.strip():
            raw_full_name = " ".join(meta_name.split())

    cleaned_phone: str | None = None
    if isinstance(raw_phone, str) and raw_phone.strip():
        p = raw_phone.strip()
        cleaned_phone = p if p.startswith("+") else f"+{p}"

    claim_institute_id: UUID | None = None
    raw_inst = payload.get("institute_id")
    if isinstance(raw_inst, str) and raw_inst.strip():
        try:
            claim_institute_id = UUID(raw_inst.strip())
        except ValueError:
            claim_institute_id = None

    claim_student_id: UUID | None = None
    raw_student = payload.get("student_id")
    if isinstance(raw_student, str) and raw_student.strip():
        try:
            claim_student_id = UUID(raw_student.strip())
        except ValueError:
            claim_student_id = None

    return AuthenticatedUser(
        user_id=user_id,
        email=raw_email if isinstance(raw_email, str) else None,
        phone=cleaned_phone,
        role=raw_role if isinstance(raw_role, str) else None,
        full_name=raw_full_name,
        institute_id=claim_institute_id,
        student_id=claim_student_id,
    )
