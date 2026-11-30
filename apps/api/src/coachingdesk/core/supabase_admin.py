"""Supabase Auth Admin API helpers for provisioning confirmed staff/teacher accounts."""

import asyncio
import json
import logging
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request
from uuid import UUID

logger = logging.getLogger("coachingdesk")


def _request_json_sync(
    *,
    method: str,
    url: str,
    service_role_key: str,
    payload: dict[str, object] | None = None,
) -> tuple[int, dict[str, object]]:
    body_bytes = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Bearer {service_role_key}",
        "apikey": service_role_key,
        "Content-Type": "application/json",
    }
    req = urllib_request.Request(url, data=body_bytes, headers=headers, method=method)
    try:
        with urllib_request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib_error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"msg": raw}
        return exc.code, parsed if isinstance(parsed, dict) else {"msg": raw}


def _create_or_lookup_supabase_user_sync(
    *,
    supabase_url: str,
    service_role_key: str,
    email: str,
    password: str,
    full_name: str,
) -> UUID | None:
    admin_base = f"{supabase_url.rstrip('/')}/auth/v1/admin/users"
    status_code, body = _request_json_sync(
        method="POST",
        url=admin_base,
        service_role_key=service_role_key,
        payload={
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {"full_name": full_name},
        },
    )
    if status_code in (200, 201) and isinstance(body.get("id"), str):
        return UUID(body["id"])

    # If the user already exists in Supabase Auth, look them up by email.
    if status_code in (400, 409, 422):
        qs = urllib_parse.urlencode({"page": 1, "per_page": 50, "filter": email})
        query_url = f"{admin_base}?{qs}"
        lookup_code, lookup_body = _request_json_sync(
            method="GET",
            url=query_url,
            service_role_key=service_role_key,
        )
        users = lookup_body.get("users")
        if lookup_code == 200 and isinstance(users, list):
            target = email.strip().lower()
            for item in users:
                if (
                    isinstance(item, dict)
                    and str(item.get("email", "")).strip().lower() == target
                    and isinstance(item.get("id"), str)
                ):
                    return UUID(item["id"])
    return None


async def provision_supabase_auth_user(
    *,
    supabase_url: str | None,
    service_role_key: str | None,
    email: str,
    password: str,
    full_name: str,
) -> UUID | None:
    """Create a confirmed Supabase Auth user when service role credentials are available.

    Returns the created/existing Supabase user UUID, or None when admin provisioning is
    unavailable or fails gracefully.
    """
    clean_url = (supabase_url or "").strip().rstrip("/")
    clean_key = (service_role_key or "").strip()
    if not clean_url or not clean_key or not password.strip():
        return None
    try:
        return await asyncio.to_thread(
            _create_or_lookup_supabase_user_sync,
            supabase_url=clean_url,
            service_role_key=clean_key,
            email=email.strip().lower(),
            password=password,
            full_name=full_name,
        )
    except Exception as exc:
        logger.warning("Supabase Admin user provisioning skipped: %s", exc)
        return None
