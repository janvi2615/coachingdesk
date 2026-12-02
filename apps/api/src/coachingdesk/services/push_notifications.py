"""Web Push notification helpers using pywebpush and async background delivery."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Sequence
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.core.config import Settings

if TYPE_CHECKING:
    from fastapi import Request

    from coachingdesk.db.session import DatabaseManager

logger = logging.getLogger(__name__)


async def upsert_push_subscription(
    session: AsyncSession,
    *,
    institute_id: UUID | None,
    user_id: str,
    role: str,
    endpoint: str,
    p256dh: str,
    auth: str,
) -> None:
    """Insert or update a user's Web Push subscription keyed by endpoint."""
    await session.execute(
        text(
            """
            INSERT INTO push_subscriptions (institute_id, user_id, role, endpoint, p256dh, auth)
            VALUES (:institute_id, :user_id, :role, :endpoint, :p256dh, :auth)
            ON CONFLICT (endpoint) DO UPDATE
                SET institute_id = EXCLUDED.institute_id,
                    user_id = EXCLUDED.user_id,
                    role = EXCLUDED.role,
                    p256dh = EXCLUDED.p256dh,
                    auth = EXCLUDED.auth
            """
        ),
        {
            "institute_id": str(institute_id) if institute_id is not None else None,
            "user_id": user_id.strip(),
            "role": role.strip().lower(),
            "endpoint": endpoint.strip(),
            "p256dh": p256dh.strip(),
            "auth": auth.strip(),
        },
    )


def _send_single_webpush(
    *,
    subscription_info: dict[str, object],
    payload_json: str,
    vapid_private_key: str,
    vapid_subject: str,
) -> int | None:
    """Synchronously send one Web Push message. Returns HTTP status to delete if expired."""
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        logger.warning("pywebpush is not installed; skipping Web Push delivery.")
        return None

    try:
        webpush(
            subscription_info=subscription_info,
            data=payload_json,
            vapid_private_key=vapid_private_key,
            vapid_claims={"sub": vapid_subject},
            ttl=86400,
        )
        return None
    except WebPushException as exc:
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        if status_code in (404, 410):
            return int(status_code)
        logger.warning("WebPush failed (status=%s): %s", status_code, exc)
        return None
    except Exception as exc:  # noqa: BLE001
        logger.warning("Unexpected WebPush error: %s", exc)
        return None


async def _dispatch_to_rows(
    db_manager: DatabaseManager,
    settings: Settings,
    *,
    rows: list[tuple[str, str, str]],
    title: str,
    body: str,
    url: str,
    tag: str | None = None,
) -> None:
    if not rows:
        return
    private_key = (
        settings.vapid_private_key.get_secret_value().strip()
        if settings.vapid_private_key is not None
        else ""
    )
    public_key = settings.vapid_public_key.strip()
    if not private_key or not public_key:
        return

    vapid_subject = settings.vapid_subject.strip() or "mailto:admin@coachingdesk.app"
    payload_json = json.dumps(
        {
            "title": title,
            "body": body,
            "url": url,
            "tag": tag or f"coachingdesk-{url}",
        }
    )

    expired_endpoints: list[str] = []
    for endpoint, p256dh, auth in rows:
        sub_info = {
            "endpoint": endpoint,
            "keys": {"p256dh": p256dh, "auth": auth},
        }
        expired_status = await asyncio.to_thread(
            _send_single_webpush,
            subscription_info=sub_info,
            payload_json=payload_json,
            vapid_private_key=private_key,
            vapid_subject=vapid_subject,
        )
        if expired_status in (404, 410):
            expired_endpoints.append(endpoint)

    if expired_endpoints:
        try:
            async with db_manager.session_factory() as cleanup_session:
                async with cleanup_session.begin():
                    await cleanup_session.execute(
                        text("DELETE FROM push_subscriptions WHERE endpoint = ANY(:endpoints)"),
                        {"endpoints": expired_endpoints},
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to clean up expired push subscriptions: %s", exc)


async def send_push_to_role(
    db_manager: DatabaseManager,
    settings: Settings,
    *,
    institute_id: UUID,
    roles: Sequence[str],
    title: str,
    body: str,
    url: str = "/",
) -> None:
    """Send a Web Push notification to all subscriptions matching roles in an institute."""
    normalized_roles = [r.strip().lower() for r in roles if r.strip()]
    if not normalized_roles:
        return
    try:
        async with db_manager.session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT endpoint, p256dh, auth
                    FROM push_subscriptions
                    WHERE institute_id = :institute_id
                      AND role = ANY(:roles)
                    """
                ),
                {"institute_id": str(institute_id), "roles": normalized_roles},
            )
            rows = [(str(r[0]), str(r[1]), str(r[2])) for r in result.fetchall()]
        await _dispatch_to_rows(
            db_manager,
            settings,
            rows=rows,
            title=title,
            body=body,
            url=url,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("send_push_to_role failed: %s", exc)


async def send_push_to_user(
    db_manager: DatabaseManager,
    settings: Settings,
    *,
    institute_id: UUID,
    user_id: str,
    title: str,
    body: str,
    url: str = "/",
) -> None:
    """Send a Web Push notification to all subscriptions belonging to a specific user_id."""
    clean_uid = user_id.strip()
    if not clean_uid:
        return
    try:
        async with db_manager.session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT endpoint, p256dh, auth
                    FROM push_subscriptions
                    WHERE institute_id = :institute_id
                      AND user_id = :user_id
                    """
                ),
                {"institute_id": str(institute_id), "user_id": clean_uid},
            )
            rows = [(str(r[0]), str(r[1]), str(r[2])) for r in result.fetchall()]
        await _dispatch_to_rows(
            db_manager,
            settings,
            rows=rows,
            title=title,
            body=body,
            url=url,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("send_push_to_user failed: %s", exc)


def _has_vapid_keys(settings: Settings) -> bool:
    private_key = (
        settings.vapid_private_key.get_secret_value().strip()
        if settings.vapid_private_key is not None
        else ""
    )
    return bool(settings.vapid_public_key.strip() and private_key)


def schedule_push_to_role(
    request: Request,
    *,
    institute_id: UUID,
    roles: Sequence[str],
    title: str,
    body: str,
    url: str = "/",
) -> None:
    """Fire-and-forget background task to push to roles without blocking the HTTP response."""
    db_manager = getattr(request.app.state, "db", None)
    settings = getattr(request.app.state, "settings", None)
    if db_manager is None or settings is None or not _has_vapid_keys(settings):
        return
    asyncio.create_task(
        send_push_to_role(
            db_manager,
            settings,
            institute_id=institute_id,
            roles=roles,
            title=title,
            body=body,
            url=url,
        )
    )


def schedule_push_to_user(
    request: Request,
    *,
    institute_id: UUID,
    user_id: str,
    title: str,
    body: str,
    url: str = "/",
) -> None:
    """Fire-and-forget background task to push to a single user without blocking the HTTP response."""
    db_manager = getattr(request.app.state, "db", None)
    settings = getattr(request.app.state, "settings", None)
    if db_manager is None or settings is None or not _has_vapid_keys(settings):
        return
    asyncio.create_task(
        send_push_to_user(
            db_manager,
            settings,
            institute_id=institute_id,
            user_id=user_id,
            title=title,
            body=body,
            url=url,
        )
    )


async def send_push_to_super_admins(
    db_manager: DatabaseManager,
    settings: Settings,
    *,
    title: str,
    body: str,
    url: str = "/super-admin",
    tag: str = "super-admin-utr",
) -> None:
    """Send a Web Push notification to all platform-level super_admin subscriptions."""
    try:
        async with db_manager.session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT endpoint, p256dh, auth
                    FROM push_subscriptions
                    WHERE role = 'super_admin'
                    """
                )
            )
            rows = [(str(r[0]), str(r[1]), str(r[2])) for r in result.fetchall()]
        await _dispatch_to_rows(
            db_manager,
            settings,
            rows=rows,
            title=title,
            body=body,
            url=url,
            tag=tag,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("send_push_to_super_admins failed: %s", exc)


def schedule_push_to_super_admins(
    request: Request,
    *,
    title: str,
    body: str,
    url: str = "/super-admin",
    tag: str = "super-admin-utr",
) -> None:
    """Fire-and-forget background task to push to all super_admin subscriptions."""
    db_manager = getattr(request.app.state, "db", None)
    settings = getattr(request.app.state, "settings", None)
    if db_manager is None or settings is None or not _has_vapid_keys(settings):
        return
    asyncio.create_task(
        send_push_to_super_admins(
            db_manager,
            settings,
            title=title,
            body=body,
            url=url,
            tag=tag,
        )
    )
