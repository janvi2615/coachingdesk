"""Database queries for SaaS 60-day trials, subscriptions, payment logs, and Super-Admin."""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import math
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.db.models import (
    Batch,
    Institute,
    InstituteMembership,
    InstituteSubscription,
    Student,
    SubscriptionPayment,
)

TRIAL_DAYS = 60


@dataclass(frozen=True, slots=True)
class SubscriptionSnapshot:
    institute_id: UUID
    plan_code: str
    status: str  # trialing | active | pending_verification | expired | locked
    trial_started_at: datetime
    trial_ends_at: datetime
    current_period_ends_at: datetime | None
    manual_lock: bool
    days_remaining: int
    is_blocked: bool
    last_payment_id: str


@dataclass(frozen=True, slots=True)
class SubscriptionPaymentRecord:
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
    metadata_json: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class SuperAdminInstituteItem:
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
    current_period_ends_at: datetime | None
    manual_lock: bool
    days_remaining: int
    is_blocked: bool
    created_at: datetime


def compute_subscription_state(
    sub: InstituteSubscription,
    *,
    now: datetime | None = None,
) -> SubscriptionSnapshot:
    """Compute effective subscription status, days remaining, and whether access is blocked."""
    ref_now = now or datetime.now(UTC)

    if sub.manual_lock or sub.status == "locked":
        return SubscriptionSnapshot(
            institute_id=sub.institute_id,
            plan_code=sub.plan_code,
            status="locked",
            trial_started_at=sub.trial_started_at,
            trial_ends_at=sub.trial_ends_at,
            current_period_ends_at=sub.current_period_ends_at,
            manual_lock=True,
            days_remaining=0,
            is_blocked=True,
            last_payment_id=sub.last_payment_id,
        )

    if sub.status == "active" and sub.current_period_ends_at is not None:
        remaining_seconds = (sub.current_period_ends_at - ref_now).total_seconds()
        if remaining_seconds > 0:
            days_left = max(1, math.ceil(remaining_seconds / 86400))
            return SubscriptionSnapshot(
                institute_id=sub.institute_id,
                plan_code=sub.plan_code,
                status="active",
                trial_started_at=sub.trial_started_at,
                trial_ends_at=sub.trial_ends_at,
                current_period_ends_at=sub.current_period_ends_at,
                manual_lock=False,
                days_remaining=days_left,
                is_blocked=False,
                last_payment_id=sub.last_payment_id,
            )

    trial_seconds = (sub.trial_ends_at - ref_now).total_seconds()
    if sub.status == "pending_verification":
        days_left = max(1, math.ceil(trial_seconds / 86400)) if trial_seconds > 0 else 0
        return SubscriptionSnapshot(
            institute_id=sub.institute_id,
            plan_code=sub.plan_code,
            status="pending_verification",
            trial_started_at=sub.trial_started_at,
            trial_ends_at=sub.trial_ends_at,
            current_period_ends_at=sub.current_period_ends_at,
            manual_lock=False,
            days_remaining=days_left,
            is_blocked=trial_seconds <= 0,
            last_payment_id=sub.last_payment_id,
        )

    if trial_seconds > 0:
        days_left = max(1, math.ceil(trial_seconds / 86400))
        return SubscriptionSnapshot(
            institute_id=sub.institute_id,
            plan_code=sub.plan_code,
            status="trialing",
            trial_started_at=sub.trial_started_at,
            trial_ends_at=sub.trial_ends_at,
            current_period_ends_at=sub.current_period_ends_at,
            manual_lock=False,
            days_remaining=days_left,
            is_blocked=False,
            last_payment_id=sub.last_payment_id,
        )

    return SubscriptionSnapshot(
        institute_id=sub.institute_id,
        plan_code=sub.plan_code,
        status="expired",
        trial_started_at=sub.trial_started_at,
        trial_ends_at=sub.trial_ends_at,
        current_period_ends_at=sub.current_period_ends_at,
        manual_lock=False,
        days_remaining=0,
        is_blocked=True,
        last_payment_id=sub.last_payment_id,
    )


async def get_or_create_institute_subscription(
    session: AsyncSession,
    institute_id: UUID,
) -> SubscriptionSnapshot:
    """Fetch an institute's subscription, creating a default 60-day trial if missing."""
    row = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if row is None:
        now = datetime.now(UTC)
        row = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code="trial_60d",
            status="trialing",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=TRIAL_DAYS),
            current_period_ends_at=None,
            manual_lock=False,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id="",
            notes="",
            created_at=now,
            updated_at=now,
        )
        session.add(row)
        await session.flush()

    return compute_subscription_state(row)


async def list_institute_subscription_payments(
    session: AsyncSession,
    institute_id: UUID,
) -> list[SubscriptionPaymentRecord]:
    """List recent subscription payment logs for an institute."""
    stmt = (
        select(SubscriptionPayment, Institute.name)
        .join(Institute, Institute.id == SubscriptionPayment.institute_id)
        .where(SubscriptionPayment.institute_id == institute_id)
        .order_by(SubscriptionPayment.created_at.desc())
        .limit(30)
    )
    rows = (await session.execute(stmt)).all()
    return [
        SubscriptionPaymentRecord(
            id=pay.id,
            institute_id=pay.institute_id,
            institute_name=inst_name,
            provider=pay.provider,
            order_id=pay.order_id,
            payment_id=pay.payment_id,
            amount_inr=float(pay.amount_inr),
            currency=pay.currency,
            status=pay.status,
            plan_code=pay.plan_code,
            created_at=pay.created_at,
            metadata_json=pay.metadata_json or {},
        )
        for pay, inst_name in rows
    ]


async def create_subscription_payment_order(
    session: AsyncSession,
    *,
    institute_id: UUID,
    provider: str,
    order_id: str,
    amount_inr: int,
    plan_code: str,
    paid_by_user_id: UUID | None,
    metadata: dict[str, Any] | None = None,
) -> SubscriptionPaymentRecord:
    """Create a pending subscription payment order record."""
    now = datetime.now(UTC)
    row = SubscriptionPayment(
        id=uuid4(),
        institute_id=institute_id,
        provider=provider,
        order_id=order_id,
        payment_id="",
        amount_inr=Decimal(str(amount_inr)),
        currency="INR",
        status="created",
        plan_code=plan_code,
        paid_by_user_id=paid_by_user_id,
        metadata_json=metadata or {},
        created_at=now,
    )
    session.add(row)
    await session.flush()
    return SubscriptionPaymentRecord(
        id=row.id,
        institute_id=row.institute_id,
        institute_name="",
        provider=row.provider,
        order_id=row.order_id,
        payment_id=row.payment_id,
        amount_inr=float(row.amount_inr),
        currency=row.currency,
        status=row.status,
        plan_code=row.plan_code,
        created_at=row.created_at,
        metadata_json=row.metadata_json or {},
    )


async def get_subscription_payment_order(
    session: AsyncSession,
    *,
    institute_id: UUID,
    order_id: str,
) -> SubscriptionPayment | None:
    """Fetch a subscription payment order belonging to the given institute."""
    return (
        await session.execute(
            select(SubscriptionPayment).where(
                SubscriptionPayment.institute_id == institute_id,
                SubscriptionPayment.order_id == order_id,
            )
        )
    ).scalar_one_or_none()


async def submit_upi_payment_proof(
    session: AsyncSession,
    *,
    institute_id: UUID,
    order_id: str,
    utr_number: str,
    amount_inr: float,
    plan_code: str,
    paid_by_user_id: UUID | None,
    payment_proof_url: str = "",
    note: str = "",
) -> SubscriptionSnapshot:
    """Record a UPI UTR/proof submission and mark the institute as pending_verification."""
    now = datetime.now(UTC)
    clean_utr = utr_number.strip().upper()

    duplicate = (
        await session.execute(
            select(SubscriptionPayment).where(
                SubscriptionPayment.payment_id == clean_utr,
                SubscriptionPayment.status.in_(("paid", "pending_verification")),
            )
        )
    ).scalar_one_or_none()
    if duplicate is not None:
        raise ValueError("This UTR / Transaction Reference ID has already been submitted.")

    metadata: dict[str, Any] = {
        "utr_number": clean_utr,
        "payment_proof_url": payment_proof_url.strip(),
        "note": note.strip(),
        "submitted_at": now.isoformat(),
    }

    order_row = None
    if order_id:
        order_row = (
            await session.execute(
                select(SubscriptionPayment).where(
                    SubscriptionPayment.institute_id == institute_id,
                    SubscriptionPayment.order_id == order_id,
                    SubscriptionPayment.status == "created",
                )
            )
        ).scalar_one_or_none()

    if order_row is not None:
        order_row.provider = "upi"
        order_row.payment_id = clean_utr
        order_row.amount_inr = Decimal(str(amount_inr))
        order_row.status = "pending_verification"
        order_row.plan_code = plan_code
        order_row.metadata_json = metadata
    else:
        session.add(
            SubscriptionPayment(
                id=uuid4(),
                institute_id=institute_id,
                provider="upi",
                order_id=order_id or f"upi_cd_{uuid4().hex[:14]}",
                payment_id=clean_utr,
                amount_inr=Decimal(str(amount_inr)),
                currency="INR",
                status="pending_verification",
                plan_code=plan_code,
                paid_by_user_id=paid_by_user_id,
                metadata_json=metadata,
                created_at=now,
            )
        )

    sub = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if sub is None:
        sub = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code=plan_code,
            status="pending_verification",
            trial_started_at=now,
            trial_ends_at=now,
            current_period_ends_at=None,
            manual_lock=False,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id=clean_utr,
            notes="UPI payment proof submitted; awaiting Super-Admin verification",
            created_at=now,
            updated_at=now,
        )
        session.add(sub)
    else:
        sub.plan_code = plan_code
        sub.status = "pending_verification"
        sub.last_payment_id = clean_utr
        sub.updated_at = now

    await session.flush()
    return compute_subscription_state(sub, now=now)


async def activate_subscription_from_payment(
    session: AsyncSession,
    *,
    institute_id: UUID,
    provider: str,
    order_id: str,
    payment_id: str,
    amount_inr: float,
    plan_code: str,
    paid_by_user_id: UUID | None = None,
    metadata: dict[str, Any] | None = None,
) -> SubscriptionSnapshot:
    """Record confirmed payment and unlock the institute subscription."""
    now = datetime.now(UTC)
    duration_days = 365 if "yearly" in plan_code else 30

    existing_pay = None
    if payment_id:
        existing_pay = (
            await session.execute(
                select(SubscriptionPayment).where(
                    SubscriptionPayment.institute_id == institute_id,
                    SubscriptionPayment.payment_id == payment_id,
                    SubscriptionPayment.status == "paid",
                )
            )
        ).scalar_one_or_none()

    if existing_pay is None:
        order_row = None
        if order_id:
            order_row = (
                await session.execute(
                    select(SubscriptionPayment).where(
                        SubscriptionPayment.institute_id == institute_id,
                        SubscriptionPayment.order_id == order_id,
                    )
                )
            ).scalar_one_or_none()

        if order_row is not None:
            order_row.payment_id = payment_id
            order_row.status = "paid"
            order_row.provider = provider
            order_row.amount_inr = Decimal(str(amount_inr))
            order_row.plan_code = plan_code
            if metadata:
                order_row.metadata_json = metadata
        else:
            session.add(
                SubscriptionPayment(
                    id=uuid4(),
                    institute_id=institute_id,
                    provider=provider,
                    order_id=order_id,
                    payment_id=payment_id,
                    amount_inr=Decimal(str(amount_inr)),
                    currency="INR",
                    status="paid",
                    plan_code=plan_code,
                    paid_by_user_id=paid_by_user_id,
                    metadata_json=metadata or {},
                    created_at=now,
                )
            )

    sub = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if sub is None:
        sub = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code=plan_code,
            status="active",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=TRIAL_DAYS),
            current_period_ends_at=now + timedelta(days=duration_days),
            manual_lock=False,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id=payment_id,
            notes="",
            created_at=now,
            updated_at=now,
        )
        session.add(sub)
    else:
        base_end = sub.current_period_ends_at if sub.current_period_ends_at and sub.current_period_ends_at > now else now
        sub.plan_code = plan_code
        sub.status = "active"
        sub.manual_lock = False
        sub.current_period_ends_at = base_end + timedelta(days=duration_days)
        sub.last_payment_id = payment_id
        sub.updated_at = now

    await session.flush()
    return compute_subscription_state(sub, now=now)


async def is_student_portal_blocked(
    session: AsyncSession,
    *,
    user_id: UUID,
    user_phone: str | None,
    institute_id: UUID | None = None,
) -> bool:
    """Return True if the student's institute subscription is expired or locked."""
    if institute_id is not None:
        snap = await get_or_create_institute_subscription(session, institute_id)
        return snap.is_blocked

    clean_phone = (user_phone or "").strip()
    stmt = select(Student.institute_id).where(Student.is_active.is_(True))
    if clean_phone:
        stmt = stmt.where((Student.user_id == user_id) | (Student.phone_e164 == clean_phone))
    else:
        stmt = stmt.where(Student.user_id == user_id)

    institute_ids = list((await session.execute(stmt)).scalars().all())
    if not institute_ids:
        return False

    for inst_id in set(institute_ids):
        snap = await get_or_create_institute_subscription(session, inst_id)
        if not snap.is_blocked:
            return False
    return True


async def is_staff_portal_blocked(
    session: AsyncSession,
    *,
    user_id: UUID,
) -> bool:
    """Return True if a non-owner staff user's institutes are all expired or locked."""
    rows = (
        await session.execute(
            select(InstituteMembership.institute_id, InstituteMembership.role).where(
                InstituteMembership.user_id == user_id,
                InstituteMembership.is_active.is_(True),
            )
        )
    ).all()
    if not rows:
        return False

    if any(role == "owner" for _, role in rows):
        return False

    for inst_id in {inst_id for inst_id, _ in rows}:
        snap = await get_or_create_institute_subscription(session, inst_id)
        if not snap.is_blocked:
            return False
    return True


async def list_all_institutes_for_super_admin(
    session: AsyncSession,
) -> list[SuperAdminInstituteItem]:
    """Return all registered institutes with owner, counts, and subscription status."""
    institutes = list(
        (await session.execute(select(Institute).order_by(Institute.created_at.desc()))).scalars().all()
    )
    if not institutes:
        return []

    subs = {
        sub.institute_id: sub
        for sub in (await session.execute(select(InstituteSubscription))).scalars().all()
    }

    owner_rows = (
        await session.execute(
            select(
                InstituteMembership.institute_id,
                InstituteMembership.email,
                InstituteMembership.display_name,
            ).where(
                InstituteMembership.role == "owner",
                InstituteMembership.is_active.is_(True),
            )
        )
    ).all()
    owner_map: dict[UUID, tuple[str, str]] = {}
    for inst_id, email, display_name in owner_rows:
        if inst_id not in owner_map:
            owner_map[inst_id] = (email or "", display_name or "")

    student_counts = {
        inst_id: count
        for inst_id, count in (
            await session.execute(
                select(Student.institute_id, func.count(Student.id))
                .where(Student.is_active.is_(True))
                .group_by(Student.institute_id)
            )
        ).all()
    }
    batch_counts = {
        inst_id: count
        for inst_id, count in (
            await session.execute(
                select(Batch.institute_id, func.count(Batch.id))
                .where(Batch.is_active.is_(True))
                .group_by(Batch.institute_id)
            )
        ).all()
    }

    now = datetime.now(UTC)
    result: list[SuperAdminInstituteItem] = []
    for inst in institutes:
        sub = subs.get(inst.id)
        if sub is None:
            trial_start = inst.created_at or now
            trial_end = trial_start + timedelta(days=TRIAL_DAYS)
            snap = SubscriptionSnapshot(
                institute_id=inst.id,
                plan_code="trial_60d",
                status="trialing" if trial_end > now else "expired",
                trial_started_at=trial_start,
                trial_ends_at=trial_end,
                current_period_ends_at=None,
                manual_lock=False,
                days_remaining=max(0, math.ceil((trial_end - now).total_seconds() / 86400)),
                is_blocked=trial_end <= now,
                last_payment_id="",
            )
        else:
            snap = compute_subscription_state(sub, now=now)

        owner_email, owner_name = owner_map.get(inst.id, ("", ""))
        result.append(
            SuperAdminInstituteItem(
                institute_id=inst.id,
                institute_name=inst.name,
                institute_slug=inst.slug,
                owner_email=owner_email,
                owner_name=owner_name,
                student_count=int(student_counts.get(inst.id, 0)),
                batch_count=int(batch_counts.get(inst.id, 0)),
                plan_code=snap.plan_code,
                status=snap.status,
                trial_started_at=snap.trial_started_at,
                trial_ends_at=snap.trial_ends_at,
                current_period_ends_at=snap.current_period_ends_at,
                manual_lock=snap.manual_lock,
                days_remaining=snap.days_remaining,
                is_blocked=snap.is_blocked,
                created_at=inst.created_at,
            )
        )
    return result


async def list_all_payment_logs_for_super_admin(
    session: AsyncSession,
    *,
    limit: int = 100,
) -> list[SubscriptionPaymentRecord]:
    """Return recent subscription payment logs across all institutes."""
    stmt = (
        select(SubscriptionPayment, Institute.name)
        .join(Institute, Institute.id == SubscriptionPayment.institute_id)
        .order_by(SubscriptionPayment.created_at.desc())
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()
    return [
        SubscriptionPaymentRecord(
            id=pay.id,
            institute_id=pay.institute_id,
            institute_name=inst_name,
            provider=pay.provider,
            order_id=pay.order_id,
            payment_id=pay.payment_id,
            amount_inr=float(pay.amount_inr),
            currency=pay.currency,
            status=pay.status,
            plan_code=pay.plan_code,
            created_at=pay.created_at,
            metadata_json=pay.metadata_json or {},
        )
        for pay, inst_name in rows
    ]


async def extend_institute_trial(
    session: AsyncSession,
    *,
    institute_id: UUID,
    days: int = 30,
) -> SubscriptionSnapshot:
    """Extend an institute's free trial by `days` from max(now, current trial_ends_at)."""
    now = datetime.now(UTC)
    sub = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if sub is None:
        sub = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code="trial_60d",
            status="trialing",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=days),
            current_period_ends_at=None,
            manual_lock=False,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id="",
            notes="Extended by Super Admin",
            created_at=now,
            updated_at=now,
        )
        session.add(sub)
    else:
        base_end = sub.trial_ends_at if sub.trial_ends_at > now else now
        sub.trial_ends_at = base_end + timedelta(days=days)
        sub.manual_lock = False
        if sub.status in ("expired", "locked"):
            sub.status = "trialing"
        sub.updated_at = now

    await session.flush()
    return compute_subscription_state(sub, now=now)


async def set_institute_lock(
    session: AsyncSession,
    *,
    institute_id: UUID,
    locked: bool,
) -> SubscriptionSnapshot:
    """Lock or unlock an institute manually from Super Admin."""
    now = datetime.now(UTC)
    sub = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if sub is None:
        sub = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code="trial_60d",
            status="locked" if locked else "trialing",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=TRIAL_DAYS),
            current_period_ends_at=None,
            manual_lock=locked,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id="",
            notes="",
            created_at=now,
            updated_at=now,
        )
        session.add(sub)
    else:
        sub.manual_lock = locked
        if locked:
            sub.status = "locked"
        else:
            if sub.current_period_ends_at and sub.current_period_ends_at > now:
                sub.status = "active"
            elif sub.trial_ends_at > now:
                sub.status = "trialing"
            else:
                sub.status = "expired"
        sub.updated_at = now

    await session.flush()
    return compute_subscription_state(sub, now=now)


async def approve_upi_payment_by_super_admin(
    session: AsyncSession,
    *,
    institute_id: UUID,
    payment_record_id: UUID | None = None,
    days: int | None = None,
    approved_by_email: str = "",
) -> SubscriptionSnapshot:
    """Approve a pending UPI payment after manual bank verification and activate the institute."""
    now = datetime.now(UTC)

    stmt = select(SubscriptionPayment).where(
        SubscriptionPayment.institute_id == institute_id,
        SubscriptionPayment.status == "pending_verification",
    )
    if payment_record_id is not None:
        stmt = stmt.where(SubscriptionPayment.id == payment_record_id)
    stmt = stmt.order_by(SubscriptionPayment.created_at.desc()).limit(1)

    payment = (await session.execute(stmt)).scalar_one_or_none()
    if payment is None:
        raise ValueError("No pending UPI payment found for this institute.")

    plan_code = payment.plan_code or "pro_monthly"
    duration_days = days if days is not None else (365 if "yearly" in plan_code else 30)

    payment.status = "paid"
    meta = dict(payment.metadata_json or {})
    meta["approved_by_email"] = approved_by_email
    meta["approved_at"] = now.isoformat()
    payment.metadata_json = meta

    sub = (
        await session.execute(
            select(InstituteSubscription).where(InstituteSubscription.institute_id == institute_id)
        )
    ).scalar_one_or_none()

    if sub is None:
        sub = InstituteSubscription(
            id=uuid4(),
            institute_id=institute_id,
            plan_code=plan_code,
            status="active",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=TRIAL_DAYS),
            current_period_ends_at=now + timedelta(days=duration_days),
            manual_lock=False,
            razorpay_customer_id="",
            razorpay_subscription_id="",
            last_payment_id=payment.payment_id,
            notes=f"UPI approved by {approved_by_email}",
            created_at=now,
            updated_at=now,
        )
        session.add(sub)
    else:
        base_end = (
            sub.current_period_ends_at
            if sub.current_period_ends_at and sub.current_period_ends_at > now
            else now
        )
        sub.plan_code = plan_code
        sub.status = "active"
        sub.manual_lock = False
        sub.current_period_ends_at = base_end + timedelta(days=duration_days)
        sub.last_payment_id = payment.payment_id
        sub.notes = f"UPI approved by {approved_by_email}"
        sub.updated_at = now

    await session.flush()
    return compute_subscription_state(sub, now=now)
