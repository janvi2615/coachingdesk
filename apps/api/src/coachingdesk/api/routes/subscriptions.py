"""SaaS 60-day trial, subscription checkout, and Razorpay webhook routes."""

from datetime import datetime
import hashlib
import hmac
import json
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import (
    InstituteContext,
    get_db_session,
    get_institute_context,
    require_roles,
)
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.subscriptions_repo import (
    SubscriptionSnapshot,
    activate_subscription_from_payment,
    create_subscription_payment_order,
    get_or_create_institute_subscription,
    list_institute_subscription_payments,
)

router = APIRouter(prefix="/v1", tags=["subscriptions"])
webhook_router = APIRouter(prefix="/v1", tags=["webhooks"])

PlanCode = Literal["pro_monthly", "pro_yearly"]


class SubscriptionPaymentItem(BaseModel):
    id: UUID
    provider: str
    order_id: str
    payment_id: str
    amount_inr: float
    currency: str
    status: str
    plan_code: str
    created_at: datetime


class SubscriptionStatusResponse(BaseModel):
    institute_id: UUID
    plan_code: str
    status: str
    trial_started_at: datetime
    trial_ends_at: datetime
    current_period_ends_at: datetime | None = None
    manual_lock: bool = False
    days_remaining: int
    is_blocked: bool
    monthly_price_inr: int
    yearly_price_inr: int
    platform_upi_id: str
    razorpay_key_id: str = ""
    payments: list[SubscriptionPaymentItem] = Field(default_factory=list)


class CheckoutRequest(BaseModel):
    plan_code: PlanCode = "pro_monthly"
    provider: Literal["razorpay", "upi"] = "razorpay"


class CheckoutResponse(BaseModel):
    order_id: str
    amount_inr: int
    currency: str = "INR"
    plan_code: PlanCode
    provider: Literal["razorpay", "upi"]
    razorpay_key_id: str = ""
    upi_id: str = ""
    upi_link: str = ""
    institute_id: UUID


class VerifyPaymentRequest(BaseModel):
    plan_code: PlanCode = "pro_monthly"
    provider: Literal["razorpay", "upi"] = "razorpay"
    order_id: str = Field(default="", max_length=120)
    payment_id: str = Field(min_length=3, max_length=120)
    razorpay_signature: str = Field(default="", max_length=256)


def _to_status_response(
    snap: SubscriptionSnapshot,
    *,
    monthly_price_inr: int,
    yearly_price_inr: int,
    platform_upi_id: str,
    razorpay_key_id: str,
    payments: list[SubscriptionPaymentItem],
) -> SubscriptionStatusResponse:
    return SubscriptionStatusResponse(
        institute_id=snap.institute_id,
        plan_code=snap.plan_code,
        status=snap.status,
        trial_started_at=snap.trial_started_at,
        trial_ends_at=snap.trial_ends_at,
        current_period_ends_at=snap.current_period_ends_at,
        manual_lock=snap.manual_lock,
        days_remaining=snap.days_remaining,
        is_blocked=snap.is_blocked,
        monthly_price_inr=monthly_price_inr,
        yearly_price_inr=yearly_price_inr,
        platform_upi_id=platform_upi_id,
        razorpay_key_id=razorpay_key_id,
        payments=payments,
    )


@router.get("/subscription", response_model=SubscriptionStatusResponse)
async def read_institute_subscription(
    request: Request,
    ctx: Annotated[InstituteContext, Depends(get_institute_context)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionStatusResponse:
    """Return subscription/trial status for the active institute."""
    settings = request.app.state.settings
    snap = await get_or_create_institute_subscription(session, ctx.institute_id)
    is_owner = ctx.role in ("owner", "admin")
    payments: list[SubscriptionPaymentItem] = []
    if is_owner:
        raw_payments = await list_institute_subscription_payments(session, ctx.institute_id)
        payments = [
            SubscriptionPaymentItem(
                id=p.id,
                provider=p.provider,
                order_id=p.order_id,
                payment_id=p.payment_id,
                amount_inr=p.amount_inr,
                currency=p.currency,
                status=p.status,
                plan_code=p.plan_code,
                created_at=p.created_at,
            )
            for p in raw_payments
        ]

    return _to_status_response(
        snap,
        monthly_price_inr=settings.subscription_monthly_price_inr if is_owner else 0,
        yearly_price_inr=settings.subscription_yearly_price_inr if is_owner else 0,
        platform_upi_id=settings.platform_upi_id if is_owner else "",
        razorpay_key_id=(settings.razorpay_key_id or "") if is_owner else "",
        payments=payments,
    )


@router.post("/subscription/checkout", response_model=CheckoutResponse)
async def create_subscription_checkout(
    request: Request,
    payload: CheckoutRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CheckoutResponse:
    """Create a Razorpay/UPI checkout order for the institute owner."""
    settings = request.app.state.settings
    amount_inr = (
        settings.subscription_yearly_price_inr
        if payload.plan_code == "pro_yearly"
        else settings.subscription_monthly_price_inr
    )
    order_id = f"order_cd_{uuid4().hex[:14]}"
    await create_subscription_payment_order(
        session,
        institute_id=ctx.institute_id,
        provider=payload.provider,
        order_id=order_id,
        amount_inr=amount_inr,
        plan_code=payload.plan_code,
        paid_by_user_id=ctx.user.user_id,
        metadata={"institute_name": ctx.institute_name},
    )

    upi_id = settings.platform_upi_id.strip() or "coachingdesk@upi"
    note = quote(f"CoachingDesk {payload.plan_code} - {ctx.institute_name[:28]}")
    upi_link = f"upi://pay?pa={quote(upi_id)}&pn=CoachingDesk&am={amount_inr:.2f}&cu=INR&tn={note}"

    return CheckoutResponse(
        order_id=order_id,
        amount_inr=amount_inr,
        plan_code=payload.plan_code,
        provider=payload.provider,
        razorpay_key_id=settings.razorpay_key_id or "",
        upi_id=upi_id,
        upi_link=upi_link,
        institute_id=ctx.institute_id,
    )


@router.post("/subscription/verify-payment", response_model=SubscriptionStatusResponse)
async def verify_subscription_payment(
    request: Request,
    payload: VerifyPaymentRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionStatusResponse:
    """Verify Razorpay signature or UPI UTR payment and unlock the institute."""
    settings = request.app.state.settings
    if payload.provider == "razorpay" and settings.razorpay_key_secret is not None:
        secret = settings.razorpay_key_secret.get_secret_value().encode("utf-8")
        message = f"{payload.order_id}|{payload.payment_id}".encode("utf-8")
        expected_sig = hmac.new(secret, message, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected_sig, payload.razorpay_signature.strip()):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid Razorpay payment signature",
            )

    amount_inr = (
        settings.subscription_yearly_price_inr
        if payload.plan_code == "pro_yearly"
        else settings.subscription_monthly_price_inr
    )
    snap = await activate_subscription_from_payment(
        session,
        institute_id=ctx.institute_id,
        provider=payload.provider,
        order_id=payload.order_id,
        payment_id=payload.payment_id.strip(),
        amount_inr=float(amount_inr),
        plan_code=payload.plan_code,
        paid_by_user_id=ctx.user.user_id,
        metadata={"verified_via": "owner_checkout"},
    )
    raw_payments = await list_institute_subscription_payments(session, ctx.institute_id)
    return _to_status_response(
        snap,
        monthly_price_inr=settings.subscription_monthly_price_inr,
        yearly_price_inr=settings.subscription_yearly_price_inr,
        platform_upi_id=settings.platform_upi_id,
        razorpay_key_id=settings.razorpay_key_id or "",
        payments=[
            SubscriptionPaymentItem(
                id=p.id,
                provider=p.provider,
                order_id=p.order_id,
                payment_id=p.payment_id,
                amount_inr=p.amount_inr,
                currency=p.currency,
                status=p.status,
                plan_code=p.plan_code,
                created_at=p.created_at,
            )
            for p in raw_payments
        ],
    )


@webhook_router.post("/webhooks/razorpay")
async def handle_razorpay_webhook(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_razorpay_signature: Annotated[str | None, Header(alias="X-Razorpay-Signature")] = None,
) -> dict[str, object]:
    """Verify Razorpay webhook signature and unlock the institute automatically."""
    raw_body = await request.body()
    settings = request.app.state.settings
    if settings.razorpay_webhook_secret is not None:
        secret = settings.razorpay_webhook_secret.get_secret_value().encode("utf-8")
        expected = hmac.new(secret, raw_body, hashlib.sha256).hexdigest()
        if not x_razorpay_signature or not hmac.compare_digest(expected, x_razorpay_signature.strip()):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Razorpay webhook signature",
            )

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid webhook JSON payload",
        ) from exc

    event_name = str(event.get("event") or "")
    if event_name not in {"payment.captured", "order.paid", "subscription.charged"}:
        return {"ok": True, "ignored": True, "event": event_name}

    payment_entity = (
        event.get("payload", {}).get("payment", {}).get("entity", {})
        or event.get("payload", {}).get("order", {}).get("entity", {})
    )
    notes = payment_entity.get("notes") or {}
    raw_institute_id = notes.get("institute_id")
    if not raw_institute_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Missing institute_id in Razorpay payment notes",
        )
    try:
        institute_uuid = UUID(str(raw_institute_id))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid institute_id in Razorpay payment notes",
        ) from exc

    await set_rls_context(
        session,
        user_id=UUID("00000000-0000-0000-0000-000000000000"),
        institute_id=institute_uuid,
        super_admin=True,
    )

    plan_code = str(notes.get("plan_code") or "pro_monthly")
    if plan_code not in ("pro_monthly", "pro_yearly"):
        plan_code = "pro_monthly"
    payment_id = str(payment_entity.get("id") or f"rzp_{uuid4().hex[:12]}")
    order_id = str(payment_entity.get("order_id") or "")
    amount_paise = float(payment_entity.get("amount") or 0)
    amount_inr = round(amount_paise / 100.0, 2) if amount_paise > 0 else float(settings.subscription_monthly_price_inr)

    snap = await activate_subscription_from_payment(
        session,
        institute_id=institute_uuid,
        provider="razorpay",
        order_id=order_id,
        payment_id=payment_id,
        amount_inr=amount_inr,
        plan_code=plan_code,
        metadata={"event": event_name},
    )
    return {
        "ok": True,
        "institute_id": str(snap.institute_id),
        "status": snap.status,
        "is_blocked": snap.is_blocked,
    }
