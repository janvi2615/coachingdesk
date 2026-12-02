"""SaaS 60-day trial, subscription checkout, and Razorpay webhook routes."""

import asyncio
import base64
from datetime import datetime
import hashlib
import hmac
import json
import re
from typing import Annotated, Literal
from urllib import error as urllib_error
from urllib import request as urllib_request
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
from coachingdesk.core.config import Settings
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.subscriptions_repo import (
    SubscriptionSnapshot,
    activate_subscription_from_payment,
    create_subscription_payment_order,
    get_or_create_institute_subscription,
    get_subscription_payment_order,
    list_institute_subscription_payments,
    submit_upi_payment_proof,
)
from coachingdesk.services.push_notifications import schedule_push_to_super_admins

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
    provider: Literal["razorpay"] = "razorpay"
    order_id: str = Field(min_length=3, max_length=120)
    payment_id: str = Field(min_length=3, max_length=120)
    razorpay_signature: str = Field(min_length=16, max_length=256)


class UpiProofRequest(BaseModel):
    plan_code: PlanCode = "pro_monthly"
    order_id: str = Field(default="", max_length=120)
    utr_number: str = Field(min_length=10, max_length=32)
    payment_proof_url: str = Field(default="", max_length=1000)
    note: str = Field(default="", max_length=500)


_UTR_RE = re.compile(r"^[A-Z0-9]{10,32}$")


def _is_razorpay_configured(settings: Settings) -> bool:
    key_id = (settings.razorpay_key_id or "").strip()
    key_secret = (
        settings.razorpay_key_secret.get_secret_value().strip()
        if settings.razorpay_key_secret is not None
        else ""
    )
    return bool(key_id and key_secret)


def _create_razorpay_order_sync(
    *,
    key_id: str,
    key_secret: str,
    amount_paise: int,
    receipt: str,
    notes: dict[str, str],
) -> dict[str, object]:
    payload = json.dumps(
        {
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt,
            "notes": notes,
        }
    ).encode("utf-8")
    auth_token = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
    req = urllib_request.Request(
        "https://api.razorpay.com/v1/orders",
        data=payload,
        headers={
            "Authorization": f"Basic {auth_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib_request.urlopen(req, timeout=10) as resp:  # noqa: S310
            return json.loads(resp.read().decode("utf-8"))
    except urllib_error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"Razorpay order creation failed ({exc.code}): {detail}") from exc
    except urllib_error.URLError as exc:
        raise RuntimeError(f"Razorpay API unreachable: {exc.reason}") from exc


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

    razorpay_enabled = _is_razorpay_configured(settings)
    return _to_status_response(
        snap,
        monthly_price_inr=settings.subscription_monthly_price_inr if is_owner else 0,
        yearly_price_inr=settings.subscription_yearly_price_inr if is_owner else 0,
        platform_upi_id=settings.platform_upi_id.strip() if is_owner else "",
        razorpay_key_id=(settings.razorpay_key_id or "").strip() if (is_owner and razorpay_enabled) else "",
        payments=payments,
    )


@router.post("/subscription/checkout", response_model=CheckoutResponse)
async def create_subscription_checkout(
    request: Request,
    payload: CheckoutRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", allow_expired_subscription=True)),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CheckoutResponse:
    """Create a real Razorpay order or UPI checkout reference for the institute owner."""
    settings = request.app.state.settings
    amount_inr = (
        settings.subscription_yearly_price_inr
        if payload.plan_code == "pro_yearly"
        else settings.subscription_monthly_price_inr
    )

    razorpay_enabled = _is_razorpay_configured(settings)
    upi_id = settings.platform_upi_id.strip()
    if payload.provider == "upi" and not upi_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Platform UPI ID is not configured on this server. Please set PLATFORM_UPI_ID or contact support.",
        )

    note = quote(f"CoachingDesk {payload.plan_code} - {ctx.institute_name[:28]}")
    upi_link = (
        f"upi://pay?pa={quote(upi_id, safe='@')}&pn=CoachingDesk&am={amount_inr:.2f}&cu=INR&tn={note}"
        if upi_id
        else ""
    )

    if payload.provider == "razorpay":
        if not razorpay_enabled or settings.razorpay_key_secret is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Razorpay is not configured on this server. Please use UPI payment instead.",
            )
        key_id = (settings.razorpay_key_id or "").strip()
        key_secret = settings.razorpay_key_secret.get_secret_value().strip()
        receipt = f"cd_{ctx.institute_id.hex[:12]}_{uuid4().hex[:8]}"
        try:
            rzp_order = await asyncio.to_thread(
                _create_razorpay_order_sync,
                key_id=key_id,
                key_secret=key_secret,
                amount_paise=int(amount_inr) * 100,
                receipt=receipt,
                notes={
                    "institute_id": str(ctx.institute_id),
                    "plan_code": payload.plan_code,
                },
            )
        except RuntimeError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=str(exc),
            ) from exc

        order_id = str(rzp_order.get("id") or "").strip()
        if not order_id:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Razorpay did not return a valid order ID.",
            )
    else:
        order_id = f"upi_cd_{uuid4().hex[:14]}"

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

    return CheckoutResponse(
        order_id=order_id,
        amount_inr=amount_inr,
        plan_code=payload.plan_code,
        provider=payload.provider,
        razorpay_key_id=(settings.razorpay_key_id or "").strip() if razorpay_enabled else "",
        upi_id=upi_id,
        upi_link=upi_link,
        institute_id=ctx.institute_id,
    )


@router.post("/subscription/verify-payment", response_model=SubscriptionStatusResponse)
async def verify_subscription_payment(
    request: Request,
    payload: VerifyPaymentRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", allow_expired_subscription=True)),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionStatusResponse:
    """Cryptographically verify a Razorpay HMAC-SHA256 payment signature before activating."""
    settings = request.app.state.settings
    if not _is_razorpay_configured(settings) or settings.razorpay_key_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Razorpay is not configured on this server.",
        )

    order_row = await get_subscription_payment_order(
        session,
        institute_id=ctx.institute_id,
        order_id=payload.order_id.strip(),
    )
    if order_row is None or order_row.provider != "razorpay":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unknown Razorpay order for this institute.",
        )

    secret = settings.razorpay_key_secret.get_secret_value().strip().encode("utf-8")
    message = f"{payload.order_id.strip()}|{payload.payment_id.strip()}".encode("utf-8")
    expected_sig = hmac.new(secret, message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_sig, payload.razorpay_signature.strip()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid Razorpay payment signature",
        )

    amount_inr = (
        settings.subscription_yearly_price_inr
        if order_row.plan_code == "pro_yearly"
        else settings.subscription_monthly_price_inr
    )
    snap = await activate_subscription_from_payment(
        session,
        institute_id=ctx.institute_id,
        provider="razorpay",
        order_id=payload.order_id.strip(),
        payment_id=payload.payment_id.strip(),
        amount_inr=float(amount_inr),
        plan_code=order_row.plan_code,
        paid_by_user_id=ctx.user.user_id,
        metadata={"verified_via": "razorpay_hmac_sha256"},
    )
    raw_payments = await list_institute_subscription_payments(session, ctx.institute_id)
    return _to_status_response(
        snap,
        monthly_price_inr=settings.subscription_monthly_price_inr,
        yearly_price_inr=settings.subscription_yearly_price_inr,
        platform_upi_id=settings.platform_upi_id.strip(),
        razorpay_key_id=(settings.razorpay_key_id or "").strip(),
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


@router.post("/subscription/upi-proof", response_model=SubscriptionStatusResponse)
async def submit_upi_subscription_proof(
    request: Request,
    payload: UpiProofRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", allow_expired_subscription=True)),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionStatusResponse:
    """Submit a UPI UTR & proof for manual Super-Admin verification (does NOT activate)."""
    settings = request.app.state.settings
    clean_utr = payload.utr_number.strip().upper().replace(" ", "")
    if not _UTR_RE.match(clean_utr):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="UTR / Transaction Reference ID must be 10-32 alphanumeric characters.",
        )

    amount_inr = (
        settings.subscription_yearly_price_inr
        if payload.plan_code == "pro_yearly"
        else settings.subscription_monthly_price_inr
    )
    try:
        snap = await submit_upi_payment_proof(
            session,
            institute_id=ctx.institute_id,
            order_id=payload.order_id.strip(),
            utr_number=clean_utr,
            amount_inr=float(amount_inr),
            plan_code=payload.plan_code,
            paid_by_user_id=ctx.user.user_id,
            payment_proof_url=payload.payment_proof_url,
            note=payload.note,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    schedule_push_to_super_admins(
        request,
        title="New Owner Subscription UTR",
        body=(
            f"{ctx.institute_name} submitted UTR {clean_utr} "
            f"(₹{amount_inr:.0f}). Tap to review & approve."
        ),
        url="/super-admin?tab=approvals",
        tag=f"super-admin-utr-{clean_utr}",
    )

    raw_payments = await list_institute_subscription_payments(session, ctx.institute_id)
    razorpay_enabled = _is_razorpay_configured(settings)
    return _to_status_response(
        snap,
        monthly_price_inr=settings.subscription_monthly_price_inr,
        yearly_price_inr=settings.subscription_yearly_price_inr,
        platform_upi_id=settings.platform_upi_id.strip(),
        razorpay_key_id=(settings.razorpay_key_id or "").strip() if razorpay_enabled else "",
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
    if settings.razorpay_webhook_secret is None or not settings.razorpay_webhook_secret.get_secret_value().strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Razorpay webhook secret is not configured",
        )
    secret = settings.razorpay_webhook_secret.get_secret_value().strip().encode("utf-8")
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
