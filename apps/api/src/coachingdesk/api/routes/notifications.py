"""Web Push subscription and live in-app notification feed endpoints."""

from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_current_user, get_db_session
from coachingdesk.core.security import AuthenticatedUser, verify_super_admin_access_token
from coachingdesk.db.models import (
    Institute,
    Notice,
    StaffPayrollRecord,
    Student,
    StudentFee,
    SubscriptionPayment,
)
from coachingdesk.db.repositories import get_active_membership
from coachingdesk.db.session import set_rls_context
from coachingdesk.services.push_notifications import upsert_push_subscription

router = APIRouter(prefix="/v1/notifications", tags=["notifications"])


class VapidPublicKeyResponse(BaseModel):
    public_key: str


class PushSubscriptionKeys(BaseModel):
    p256dh: str = Field(min_length=1, max_length=512)
    auth: str = Field(min_length=1, max_length=512)


class SubscribePushRequest(BaseModel):
    endpoint: str = Field(min_length=8, max_length=2048)
    keys: PushSubscriptionKeys
    institute_id: UUID | None = None


class SubscribePushResponse(BaseModel):
    status: str = "subscribed"
    role: str


class NotificationFeedItem(BaseModel):
    id: str
    title: str
    body: str
    url: str = "/"
    type: str = "general"
    created_at: datetime | None = None
    is_unread: bool = True


class NotificationFeedResponse(BaseModel):
    items: list[NotificationFeedItem]
    unread_count: int


async def _resolve_student_identity(
    session: AsyncSession,
    current_user: AuthenticatedUser,
) -> tuple[UUID, UUID] | None:
    """Return (student_id, institute_id) for the logged-in student."""
    await set_rls_context(
        session,
        user_id=current_user.user_id,
        institute_id=current_user.institute_id,
        student_id=current_user.student_id,
        user_email=current_user.email,
        user_phone=current_user.phone,
    )
    filters = []
    if current_user.student_id is not None:
        filters.append(Student.id == current_user.student_id)
    filters.append(Student.user_id == current_user.user_id)
    if current_user.phone:
        filters.append(Student.phone_e164 == current_user.phone)
    stmt = (
        select(Student.id, Student.institute_id)
        .where(Student.is_active.is_(True), or_(*filters))
        .limit(1)
    )
    if current_user.institute_id is not None:
        stmt = stmt.where(Student.institute_id == current_user.institute_id)
    row = (await session.execute(stmt)).first()
    if row is None:
        return None
    return row[0], row[1]


def _normalize_push_role(membership_role: str) -> str:
    if membership_role == "faculty":
        return "teacher"
    return membership_role


def _is_super_admin_user(request: Request, current_user: AuthenticatedUser) -> bool:
    if current_user.role == "super_admin":
        return True
    settings = request.app.state.settings
    user_email = (current_user.email or "").strip().lower()
    return bool(user_email and user_email in settings.super_admin_email_set)


def _has_verified_super_admin_gate(
    request: Request,
    current_user: AuthenticatedUser,
    x_super_admin_token: str | None,
) -> bool:
    settings = request.app.state.settings
    if not (settings.super_admin_phone or "").strip():
        return True
    if not x_super_admin_token:
        return False
    return verify_super_admin_access_token(
        x_super_admin_token,
        expected_user_id=current_user.user_id,
        settings=settings,
    )


@router.get("/vapid-public-key", response_model=VapidPublicKeyResponse)
async def get_vapid_public_key(request: Request) -> VapidPublicKeyResponse:
    """Return the server's VAPID public key for browser push subscription."""
    settings = request.app.state.settings
    return VapidPublicKeyResponse(public_key=(settings.vapid_public_key or "").strip())


@router.post("/subscribe", response_model=SubscribePushResponse)
async def subscribe_push_notifications(
    request: Request,
    payload: SubscribePushRequest,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_institute_id: Annotated[str | None, Header(alias="X-Institute-Id")] = None,
    x_super_admin_token: Annotated[str | None, Header(alias="X-Super-Admin-Token")] = None,
) -> SubscribePushResponse:
    """Save or update a Web Push subscription for super_admin, owner, teacher, or student."""
    if current_user.role == "student":
        resolved = await _resolve_student_identity(session, current_user)
        if resolved is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Student profile not found",
            )
        student_id, institute_id = resolved
        await upsert_push_subscription(
            session,
            institute_id=institute_id,
            user_id=str(student_id),
            role="student",
            endpoint=payload.endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth,
        )
        return SubscribePushResponse(status="subscribed", role="student")

    raw_institute_id = (x_institute_id or "").strip() or (
        str(payload.institute_id) if payload.institute_id is not None else ""
    )
    if not raw_institute_id:
        if _is_super_admin_user(request, current_user):
            if not _has_verified_super_admin_gate(request, current_user, x_super_admin_token):
                raise HTTPException(
                    status_code=status.HTTP_423_LOCKED,
                    detail="Super Admin mobile verification required",
                )
            await upsert_push_subscription(
                session,
                institute_id=None,
                user_id=str(current_user.user_id),
                role="super_admin",
                endpoint=payload.endpoint,
                p256dh=payload.keys.p256dh,
                auth=payload.keys.auth,
            )
            return SubscribePushResponse(status="subscribed", role="super_admin")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing X-Institute-Id header",
        )
    try:
        institute_uuid = UUID(raw_institute_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid X-Institute-Id header",
        ) from exc

    await set_rls_context(session, user_id=current_user.user_id)
    membership = await get_active_membership(
        session,
        user_id=current_user.user_id,
        institute_id=institute_uuid,
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this institute",
        )

    push_role = _normalize_push_role(membership.role)
    await upsert_push_subscription(
        session,
        institute_id=institute_uuid,
        user_id=str(current_user.user_id),
        role=push_role,
        endpoint=payload.endpoint,
        p256dh=payload.keys.p256dh,
        auth=payload.keys.auth,
    )
    return SubscribePushResponse(status="subscribed", role=push_role)


@router.get("/feed", response_model=NotificationFeedResponse)
async def get_notification_feed(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_institute_id: Annotated[str | None, Header(alias="X-Institute-Id")] = None,
    x_super_admin_token: Annotated[str | None, Header(alias="X-Super-Admin-Token")] = None,
) -> NotificationFeedResponse:
    """Return recent role-relevant alerts and unread count for the top-bar Notification Bell."""
    now = datetime.now(UTC)
    recent_cutoff = now - timedelta(days=3)
    items: list[NotificationFeedItem] = []

    if current_user.role == "student":
        resolved = await _resolve_student_identity(session, current_user)
        if resolved is None:
            return NotificationFeedResponse(items=[], unread_count=0)
        student_id, institute_id = resolved
        await set_rls_context(
            session,
            user_id=current_user.user_id,
            institute_id=institute_id,
            student_id=student_id,
            user_phone=current_user.phone,
        )

        fee_rows = (
            await session.execute(
                select(StudentFee)
                .where(
                    StudentFee.institute_id == institute_id,
                    StudentFee.student_id == student_id,
                    StudentFee.status == "paid",
                )
                .order_by(desc(StudentFee.paid_at), desc(StudentFee.updated_at))
                .limit(5)
            )
        ).scalars().all()
        for fee in fee_rows:
            ts = fee.paid_at or fee.updated_at
            items.append(
                NotificationFeedItem(
                    id=f"fee-{fee.id}",
                    title="Fee Payment Approved",
                    body=f"{fee.fee_label} (₹{float(fee.amount):.0f}) marked PAID"
                    + (f" • Receipt {fee.receipt_number}" if fee.receipt_number else ""),
                    url="/fees",
                    type="fee_paid",
                    created_at=ts,
                    is_unread=bool(ts and ts >= recent_cutoff),
                )
            )

        notice_rows = (
            await session.execute(
                select(Notice)
                .where(Notice.institute_id == institute_id, Notice.is_active.is_(True))
                .order_by(desc(Notice.created_at))
                .limit(8)
            )
        ).scalars().all()
        for notice in notice_rows:
            items.append(
                NotificationFeedItem(
                    id=f"notice-{notice.id}",
                    title=f"Notice: {notice.title}",
                    body=notice.message[:120],
                    url="/notices",
                    type="notice",
                    created_at=notice.created_at,
                    is_unread=notice.created_at >= recent_cutoff,
                )
            )

        items.sort(key=lambda item: item.created_at or datetime.min.replace(tzinfo=UTC), reverse=True)
        unread_count = sum(1 for item in items if item.is_unread)
        return NotificationFeedResponse(items=items[:15], unread_count=unread_count)

    # Platform Super Admin (no X-Institute-Id required)
    if not x_institute_id or not x_institute_id.strip():
        if _is_super_admin_user(request, current_user) and _has_verified_super_admin_gate(
            request, current_user, x_super_admin_token
        ):
            user_email = (current_user.email or "").strip().lower()
            await set_rls_context(
                session,
                user_id=current_user.user_id,
                user_email=user_email,
                super_admin=True,
            )
            pending_rows = (
                await session.execute(
                    select(SubscriptionPayment, Institute.name)
                    .join(Institute, Institute.id == SubscriptionPayment.institute_id)
                    .where(SubscriptionPayment.status == "pending_verification")
                    .order_by(desc(SubscriptionPayment.created_at))
                    .limit(20)
                )
            ).all()
            for pay, inst_name in pending_rows:
                items.append(
                    NotificationFeedItem(
                        id=f"sub-utr-{pay.id}",
                        title="New Owner Subscription UTR",
                        body=(
                            f"{inst_name} submitted UTR {pay.payment_id} "
                            f"(₹{float(pay.amount_inr):.0f}). Tap to review & approve."
                        ),
                        url="/super-admin?tab=approvals",
                        type="subscription_utr",
                        created_at=pay.created_at,
                        is_unread=True,
                    )
                )
            return NotificationFeedResponse(items=items, unread_count=len(items))
        return NotificationFeedResponse(items=[], unread_count=0)
    try:
        institute_uuid = UUID(x_institute_id.strip())
    except ValueError:
        return NotificationFeedResponse(items=[], unread_count=0)

    await set_rls_context(session, user_id=current_user.user_id)
    membership = await get_active_membership(
        session,
        user_id=current_user.user_id,
        institute_id=institute_uuid,
    )
    if membership is None:
        return NotificationFeedResponse(items=[], unread_count=0)

    await set_rls_context(
        session,
        user_id=current_user.user_id,
        institute_id=institute_uuid,
        user_email=current_user.email,
        user_phone=current_user.phone,
    )

    if membership.role in ("owner", "admin", "front_desk"):
        proof_rows = (
            await session.execute(
                select(StudentFee, Student.full_name)
                .join(Student, Student.id == StudentFee.student_id)
                .where(
                    StudentFee.institute_id == institute_uuid,
                    StudentFee.status == "verification_pending",
                )
                .order_by(desc(StudentFee.proof_submitted_at), desc(StudentFee.updated_at))
                .limit(10)
            )
        ).all()
        for fee, student_name in proof_rows:
            ts = fee.proof_submitted_at or fee.updated_at
            items.append(
                NotificationFeedItem(
                    id=f"proof-{fee.id}",
                    title="New Fee Payment Proof",
                    body=f"{student_name} submitted ₹{float(fee.amount):.0f} ({fee.fee_label})",
                    url="/fees",
                    type="fee_proof",
                    created_at=ts,
                    is_unread=True,
                )
            )

    if membership.role == "owner":
        sub_rows = (
            await session.execute(
                select(SubscriptionPayment)
                .where(
                    SubscriptionPayment.institute_id == institute_uuid,
                    SubscriptionPayment.provider == "upi",
                    SubscriptionPayment.status == "paid",
                    SubscriptionPayment.created_at >= recent_cutoff,
                )
                .order_by(desc(SubscriptionPayment.created_at))
                .limit(3)
            )
        ).scalars().all()
        for sub_pay in sub_rows:
            items.append(
                NotificationFeedItem(
                    id=f"sub-paid-{sub_pay.id}",
                    title="Subscription Payment Approved",
                    body=(
                        f"UTR {sub_pay.payment_id} (₹{float(sub_pay.amount_inr):.0f}) "
                        "verified & subscription activated."
                    ),
                    url="/billing",
                    type="subscription_approved",
                    created_at=sub_pay.created_at,
                    is_unread=True,
                )
            )

    notice_rows = (
        await session.execute(
            select(Notice)
            .where(Notice.institute_id == institute_uuid, Notice.is_active.is_(True))
            .order_by(desc(Notice.created_at))
            .limit(8)
        )
    ).scalars().all()
    for notice in notice_rows:
        is_teacher_unread = membership.role == "faculty" and notice.created_at >= recent_cutoff
        items.append(
            NotificationFeedItem(
                id=f"notice-{notice.id}",
                title=f"Notice: {notice.title}",
                body=notice.message[:120],
                url="/notices",
                type="notice",
                created_at=notice.created_at,
                is_unread=is_teacher_unread,
            )
        )

    if membership.role == "faculty":
        payroll_rows = (
            await session.execute(
                select(StaffPayrollRecord)
                .where(
                    StaffPayrollRecord.institute_id == institute_uuid,
                    StaffPayrollRecord.staff_id == current_user.user_id,
                    StaffPayrollRecord.status == "paid",
                )
                .order_by(desc(StaffPayrollRecord.updated_at))
                .limit(3)
            )
        ).scalars().all()
        for pay in payroll_rows:
            items.append(
                NotificationFeedItem(
                    id=f"payroll-{pay.id}",
                    title="Salary / Payroll Paid",
                    body=f"Payroll for {pay.payroll_month} marked as paid.",
                    url="/notices",
                    type="payroll",
                    created_at=pay.updated_at,
                    is_unread=pay.updated_at >= recent_cutoff,
                )
            )

    items.sort(key=lambda item: item.created_at or datetime.min.replace(tzinfo=UTC), reverse=True)
    unread_count = sum(1 for item in items if item.is_unread)
    return NotificationFeedResponse(items=items[:15], unread_count=unread_count)
