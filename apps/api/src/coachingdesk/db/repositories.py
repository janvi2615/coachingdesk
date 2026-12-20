"""Database queries for institutes and user memberships."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.db.models import (
    Batch,
    Institute,
    InstituteMembership,
    InstituteSubscription,
    Student,
)


class DuplicateInstituteSlugError(Exception):
    """Raised when an institute slug already exists."""


@dataclass(frozen=True, slots=True)
class MembershipRecord:
    """Active institute membership details for a user."""

    institute_id: UUID
    institute_name: str
    institute_slug: str
    role: str
    batch_count: int = 0
    student_count: int = 0


async def list_user_memberships(session: AsyncSession, user_id: UUID) -> list[MembershipRecord]:
    """Return all active institute memberships for the given user with batch and student counts."""
    stmt = (
        select(
            Institute.id,
            Institute.name,
            Institute.slug,
            InstituteMembership.role,
        )
        .join(InstituteMembership, InstituteMembership.institute_id == Institute.id)
        .where(
            InstituteMembership.user_id == user_id,
            InstituteMembership.is_active.is_(True),
            Institute.is_active.is_(True),
        )
        .order_by(Institute.name.asc())
    )
    rows = (await session.execute(stmt)).all()
    if not rows:
        return []

    institute_ids = [row.id for row in rows]
    batch_counts_stmt = (
        select(Batch.institute_id, func.count(Batch.id))
        .where(
            Batch.institute_id.in_(institute_ids),
            Batch.is_active.is_(True),
        )
        .group_by(Batch.institute_id)
    )
    student_counts_stmt = (
        select(Student.institute_id, func.count(Student.id))
        .where(
            Student.institute_id.in_(institute_ids),
            Student.is_active.is_(True),
        )
        .group_by(Student.institute_id)
    )
    batch_counts = {
        inst_id: int(cnt)
        for inst_id, cnt in (await session.execute(batch_counts_stmt)).all()
    }
    student_counts = {
        inst_id: int(cnt)
        for inst_id, cnt in (await session.execute(student_counts_stmt)).all()
    }

    return [
        MembershipRecord(
            institute_id=row.id,
            institute_name=row.name,
            institute_slug=row.slug,
            role=row.role,
            batch_count=batch_counts.get(row.id, 0),
            student_count=student_counts.get(row.id, 0),
        )
        for row in rows
    ]


async def get_active_membership(
    session: AsyncSession,
    *,
    user_id: UUID,
    institute_id: UUID,
) -> MembershipRecord | None:
    """Return the user's active membership in a specific institute, if any."""
    stmt = (
        select(
            Institute.id,
            Institute.name,
            Institute.slug,
            InstituteMembership.role,
        )
        .join(InstituteMembership, InstituteMembership.institute_id == Institute.id)
        .where(
            InstituteMembership.user_id == user_id,
            InstituteMembership.institute_id == institute_id,
            InstituteMembership.is_active.is_(True),
            Institute.is_active.is_(True),
        )
    )
    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        return None
    return MembershipRecord(
        institute_id=row.id,
        institute_name=row.name,
        institute_slug=row.slug,
        role=row.role,
    )


async def create_institute_with_owner(
    session: AsyncSession,
    *,
    owner_user_id: UUID,
    name: str,
    slug: str,
    owner_email: str | None = None,
    owner_display_name: str | None = None,
) -> MembershipRecord:
    """Create an institute and assign the creating user as its active owner."""
    now = datetime.now(UTC)
    institute_id = uuid4()
    clean_email = (owner_email or "").strip().lower()
    if owner_display_name and owner_display_name.strip():
        clean_display_name = " ".join(w.capitalize() for w in owner_display_name.split())
    elif clean_email and "@" in clean_email:
        local = clean_email.split("@", 1)[0].replace(".", " ").replace("_", " ").replace("-", " ")
        clean_display_name = " ".join(w.capitalize() for w in local.split()) or "Owner"
    else:
        clean_display_name = ""

    institute = Institute(
        id=institute_id,
        name=name,
        slug=slug,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    membership = InstituteMembership(
        id=uuid4(),
        institute_id=institute_id,
        user_id=owner_user_id,
        role="owner",
        display_name=clean_display_name,
        email=clean_email,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    session.add(institute)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise DuplicateInstituteSlugError from exc

    session.add(membership)
    subscription = InstituteSubscription(
        id=uuid4(),
        institute_id=institute_id,
        plan_code="trial_60d",
        status="trialing",
        trial_started_at=now,
        trial_ends_at=now + timedelta(days=60),
        current_period_ends_at=None,
        manual_lock=False,
        razorpay_customer_id="",
        razorpay_subscription_id="",
        last_payment_id="",
        notes="",
        created_at=now,
        updated_at=now,
    )
    session.add(subscription)
    await session.flush()
    return MembershipRecord(
        institute_id=institute_id,
        institute_name=name,
        institute_slug=slug,
        role="owner",
    )
