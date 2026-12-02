"""Protected Super-Admin platform-owner routes (/v1/super-admin)."""

from datetime import datetime
import hmac
import re
import time
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_current_user, get_db_session
from coachingdesk.core.security import (
    AuthenticatedUser,
    create_super_admin_access_token,
    verify_super_admin_access_token,
)
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.subscriptions_repo import (
    approve_upi_payment_by_super_admin,
    extend_institute_trial,
    list_all_institutes_for_super_admin,
    list_all_payment_logs_for_super_admin,
    set_institute_lock,
)
from coachingdesk.services.push_notifications import schedule_push_to_role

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
    metadata_json: dict[str, Any] = Field(default_factory=dict)


class SuperAdminSummary(BaseModel):
    total_institutes: int
    trialing_count: int
    active_paid_count: int
    pending_verification_count: int = 0
    expired_or_locked_count: int
    total_revenue_inr: float


class SuperAdminOverviewResponse(BaseModel):
    summary: SuperAdminSummary
    institutes: list[SuperAdminInstituteResponseItem]
    payment_logs: list[SuperAdminPaymentLogItem]


class ExtendTrialRequest(BaseModel):
    days: int = Field(default=30, ge=1, le=365)


class ApproveUpiRequest(BaseModel):
    payment_record_id: UUID | None = None
    days: int | None = Field(default=None, ge=1, le=365)


class InstituteActionResponse(BaseModel):
    institute_id: UUID
    status: str
    trial_ends_at: datetime
    days_remaining: int
    manual_lock: bool
    is_blocked: bool


class SuperAdminAuthStatusResponse(BaseModel):
    phone_verification_required: bool


class VerifySuperAdminPhoneRequest(BaseModel):
    phone: str = Field(min_length=4, max_length=24)


class VerifySuperAdminPhoneResponse(BaseModel):
    verified: bool
    super_admin_token: str | None = None
    fallback_to_owner: bool = False


_PHONE_RATE_LIMIT_WINDOW_SECONDS = 15 * 60
_PHONE_RATE_LIMIT_MAX_FAILURES = 5
_FAILED_PHONE_ATTEMPTS: dict[str, list[float]] = {}


def _normalize_last10_digits(raw_phone: str) -> str:
    digits = re.sub(r"\D", "", raw_phone or "")
    return digits[-10:] if len(digits) >= 10 else ""


def _prune_and_check_rate_limit(key: str) -> None:
    now = time.monotonic()
    cutoff = now - _PHONE_RATE_LIMIT_WINDOW_SECONDS
    recent = [ts for ts in _FAILED_PHONE_ATTEMPTS.get(key, []) if ts >= cutoff]
    if recent:
        _FAILED_PHONE_ATTEMPTS[key] = recent
    else:
        _FAILED_PHONE_ATTEMPTS.pop(key, None)
    if len(recent) >= _PHONE_RATE_LIMIT_MAX_FAILURES:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed verification attempts. Please wait 15 minutes.",
        )


def _record_failed_phone_attempt(key: str) -> None:
    now = time.monotonic()
    cutoff = now - _PHONE_RATE_LIMIT_WINDOW_SECONDS
    recent = [ts for ts in _FAILED_PHONE_ATTEMPTS.get(key, []) if ts >= cutoff]
    recent.append(now)
    _FAILED_PHONE_ATTEMPTS[key] = recent


async def require_super_admin_identity(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> AuthenticatedUser:
    """Verify the signed-in user's email is configured as a platform Super-Admin."""
    settings = request.app.state.settings
    user_email = (current_user.email or "").strip().lower()
    if not user_email or user_email not in settings.super_admin_email_set:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super-Admin access required",
        )
    return current_user


async def require_super_admin(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_super_admin_identity)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_super_admin_token: Annotated[str | None, Header(alias="X-Super-Admin-Token")] = None,
) -> AuthenticatedUser:
    """Verify Super-Admin identity, optional mobile-gate token, and enable Super-Admin RLS."""
    settings = request.app.state.settings
    user_email = (current_user.email or "").strip().lower()
    if (settings.super_admin_phone or "").strip():
        if not x_super_admin_token or not verify_super_admin_access_token(
            x_super_admin_token,
            expected_user_id=current_user.user_id,
            settings=settings,
        ):
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="Super Admin mobile verification required",
            )
    await set_rls_context(
        session,
        user_id=current_user.user_id,
        user_email=user_email,
        super_admin=True,
    )
    return current_user


@router.get("/auth-status", response_model=SuperAdminAuthStatusResponse)
async def read_super_admin_auth_status(
    request: Request,
    _: Annotated[AuthenticatedUser, Depends(require_super_admin_identity)],
) -> SuperAdminAuthStatusResponse:
    """Return whether Super Admin access requires mobile number verification."""
    settings = request.app.state.settings
    return SuperAdminAuthStatusResponse(
        phone_verification_required=bool((settings.super_admin_phone or "").strip())
    )


@router.post("/verify-phone", response_model=VerifySuperAdminPhoneResponse)
async def verify_super_admin_phone(
    request: Request,
    payload: VerifySuperAdminPhoneRequest,
    current_user: Annotated[AuthenticatedUser, Depends(require_super_admin_identity)],
) -> VerifySuperAdminPhoneResponse:
    """Verify the Super Admin's registered 10-digit mobile number or signal Owner fallback."""
    settings = request.app.state.settings
    user_key = str(current_user.user_id)
    _prune_and_check_rate_limit(user_key)

    expected_digits = _normalize_last10_digits(settings.super_admin_phone or "")
    user_email = (current_user.email or "").strip().lower()
    if not expected_digits:
        token = create_super_admin_access_token(
            user_id=current_user.user_id,
            email=user_email,
            settings=settings,
            expires_hours=12,
        )
        return VerifySuperAdminPhoneResponse(
            verified=True,
            super_admin_token=token,
            fallback_to_owner=False,
        )

    submitted_digits = _normalize_last10_digits(payload.phone)
    if len(submitted_digits) == 10 and hmac.compare_digest(submitted_digits, expected_digits):
        _FAILED_PHONE_ATTEMPTS.pop(user_key, None)
        token = create_super_admin_access_token(
            user_id=current_user.user_id,
            email=user_email,
            settings=settings,
            expires_hours=12,
        )
        return VerifySuperAdminPhoneResponse(
            verified=True,
            super_admin_token=token,
            fallback_to_owner=False,
        )

    _record_failed_phone_attempt(user_key)
    return VerifySuperAdminPhoneResponse(
        verified=False,
        super_admin_token=None,
        fallback_to_owner=True,
    )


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
    pending_verification_count = sum(
        1 for item in institutes if item.status == "pending_verification"
    )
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
            pending_verification_count=pending_verification_count,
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
                metadata_json=log.metadata_json,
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


@router.post("/institutes/{institute_id}/approve-upi", response_model=InstituteActionResponse)
async def super_admin_approve_upi(
    request: Request,
    institute_id: UUID,
    admin_user: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    payload: ApproveUpiRequest | None = None,
) -> InstituteActionResponse:
    """Approve a pending UPI payment after manual bank verification and activate the institute."""
    try:
        snap = await approve_upi_payment_by_super_admin(
            session,
            institute_id=institute_id,
            payment_record_id=payload.payment_record_id if payload else None,
            days=payload.days if payload else None,
            approved_by_email=(admin_user.email or "").strip(),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    schedule_push_to_role(
        request,
        institute_id=institute_id,
        roles=["owner"],
        title="Subscription Payment Approved",
        body="Your coaching subscription payment has been verified and activated.",
        url="/billing",
    )

    return InstituteActionResponse(
        institute_id=snap.institute_id,
        status=snap.status,
        trial_ends_at=snap.trial_ends_at,
        days_remaining=snap.days_remaining,
        manual_lock=snap.manual_lock,
        is_blocked=snap.is_blocked,
    )
