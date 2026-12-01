"""Protected Super-Admin platform-owner routes (/v1/super-admin)."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_current_user, get_db_session
from coachingdesk.core.security import AuthenticatedUser
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.subscriptions_repo import (
    extend_institute_trial,
    list_all_institutes_for_super_admin,
    list_all_payment_logs_for_super_admin,
    set_institute_lock,
)

router = APIRouter(prefix="/v1/super-admin", tags=["super-admin"])


class SuperAdminInstituteResponseItem(BaseModel):
    institute_id: UUID
    institute_name: str
    institute_slug: str
    owner_email: str
    owner_name: str
    student_count: int
    batch_count: int
    plan_code: str
    status: str
    trial_started_at: datetime
    trial_ends_at: datetime
    current_period_ends_at: datetime | None = None
    manual_lock: bool
    days_remaining: int
    is_blocked: bool
    created_at: datetime


class SuperAdminPaymentLogItem(BaseModel):
    id: UUID
    institute_id: UUID
    institute_name: str
    provider: str
    order_id: str
    payment_id: str
    amount_inr: float
    currency: str
    status: str
    plan_code: str
    created_at: datetime


class SuperAdminSummary(BaseModel):
    total_institutes: int
    trialing_count: int
    active_paid_count: int
    expired_or_locked_count: int
    total_revenue_inr: float


class SuperAdminOverviewResponse(BaseModel):
    summary: SuperAdminSummary
    institutes: list[SuperAdminInstituteResponseItem]
    payment_logs: list[SuperAdminPaymentLogItem]


class ExtendTrialRequest(BaseModel):
    days: int = Field(default=30, ge=1, le=365)


class InstituteActionResponse(BaseModel):
    institute_id: UUID
    status: str
    trial_ends_at: datetime
    days_remaining: int
    manual_lock: bool
    is_blocked: bool


async def require_super_admin(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AuthenticatedUser:
    """Verify the signed-in user is configured as a platform Super-Admin."""
    settings = request.app.state.settings
    user_email = (current_user.email or "").strip().lower()
    if not user_email or user_email not in settings.super_admin_email_set:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super-Admin access required",
        )
    await set_rls_context(
        session,
        user_id=current_user.user_id,
        user_email=user_email,
        super_admin=True,
    )
    return current_user


@router.get("/overview", response_model=SuperAdminOverviewResponse)
async def read_super_admin_overview(
    _: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SuperAdminOverviewResponse:
    """Return all registered institutes, trial/subscription status, and payment logs."""
    institutes = await list_all_institutes_for_super_admin(session)
    payment_logs = await list_all_payment_logs_for_super_admin(session)

    trialing_count = sum(1 for item in institutes if item.status == "trialing")
    active_paid_count = sum(1 for item in institutes if item.status == "active")
    expired_or_locked_count = sum(1 for item in institutes if item.is_blocked)
    total_revenue_inr = round(
        sum(p.amount_inr for p in payment_logs if p.status == "paid"),
        2,
    )

    return SuperAdminOverviewResponse(
        summary=SuperAdminSummary(
            total_institutes=len(institutes),
            trialing_count=trialing_count,
            active_paid_count=active_paid_count,
            expired_or_locked_count=expired_or_locked_count,
            total_revenue_inr=total_revenue_inr,
        ),
        institutes=[
            SuperAdminInstituteResponseItem(
                institute_id=item.institute_id,
                institute_name=item.institute_name,
                institute_slug=item.institute_slug,
                owner_email=item.owner_email,
                owner_name=item.owner_name,
                student_count=item.student_count,
                batch_count=item.batch_count,
                plan_code=item.plan_code,
                status=item.status,
                trial_started_at=item.trial_started_at,
                trial_ends_at=item.trial_ends_at,
                current_period_ends_at=item.current_period_ends_at,
                manual_lock=item.manual_lock,
                days_remaining=item.days_remaining,
                is_blocked=item.is_blocked,
                created_at=item.created_at,
            )
            for item in institutes
        ],
        payment_logs=[
            SuperAdminPaymentLogItem(
                id=log.id,
                institute_id=log.institute_id,
                institute_name=log.institute_name,
                provider=log.provider,
                order_id=log.order_id,
                payment_id=log.payment_id,
                amount_inr=log.amount_inr,
                currency=log.currency,
                status=log.status,
                plan_code=log.plan_code,
                created_at=log.created_at,
            )
            for log in payment_logs
        ],
    )


@router.post(
    "/institutes/{institute_id}/extend-trial",
    response_model=InstituteActionResponse,
)
async def super_admin_extend_trial(
    institute_id: UUID,
    payload: ExtendTrialRequest,
    _: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> InstituteActionResponse:
    """Extend an institute's free trial by N days and unlock if expired/locked."""
    snap = await extend_institute_trial(session, institute_id=institute_id, days=payload.days)
    return InstituteActionResponse(
        institute_id=snap.institute_id,
        status=snap.status,
        trial_ends_at=snap.trial_ends_at,
        days_remaining=snap.days_remaining,
        manual_lock=snap.manual_lock,
        is_blocked=snap.is_blocked,
    )


@router.post("/institutes/{institute_id}/lock", response_model=InstituteActionResponse)
async def super_admin_lock_institute(
    institute_id: UUID,
    _: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> InstituteActionResponse:
    """Lock an institute manually."""
    snap = await set_institute_lock(session, institute_id=institute_id, locked=True)
    return InstituteActionResponse(
        institute_id=snap.institute_id,
        status=snap.status,
        trial_ends_at=snap.trial_ends_at,
        days_remaining=snap.days_remaining,
        manual_lock=snap.manual_lock,
        is_blocked=snap.is_blocked,
    )


@router.post("/institutes/{institute_id}/unlock", response_model=InstituteActionResponse)
async def super_admin_unlock_institute(
    institute_id: UUID,
    _: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> InstituteActionResponse:
    """Unlock an institute manually."""
    snap = await set_institute_lock(session, institute_id=institute_id, locked=False)
    return InstituteActionResponse(
        institute_id=snap.institute_id,
        status=snap.status,
        trial_ends_at=snap.trial_ends_at,
        days_remaining=snap.days_remaining,
        manual_lock=snap.manual_lock,
        is_blocked=snap.is_blocked,
    )
