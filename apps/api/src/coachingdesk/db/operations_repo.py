"""Database operations for batches, staff invites, students, attendance, marks, and notes."""

import hmac
import re
import secrets
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.db.models import (
    AttendanceRecord,
    Batch,
    BatchEnrollment,
    Institute,
    InstituteMembership,
    Notice,
    StaffInvite,
    Student,
    StudyMaterial,
    Test,
    TestMark,
)

_PHONE_RE = re.compile(r"^\+[1-9][0-9]{7,14}$")


class ConflictError(Exception):
    """Raised when a duplicate unique record is submitted."""


class NotFoundError(Exception):
    """Raised when a target record does not exist in this institute."""


class InvalidPhoneError(Exception):
    """Raised when a phone number cannot be normalized to E.164 format."""


class InvalidCredentialsError(Exception):
    """Raised when student mobile number or 4-digit PIN is invalid."""


class ValidationError(Exception):
    """Raised when an operation violates business constraints."""


def format_proper_name(raw_name: str | None) -> str:
    """Normalize whitespace and capitalize each word of a person's name."""
    if not raw_name:
        return ""
    words = [part for part in raw_name.strip().split() if part]
    return " ".join(
        word[0].upper() + word[1:].lower() if len(word) > 1 else word.upper()
        for word in words
    )


def derive_name_from_email(email: str | None) -> str:
    """Derive a clean Title Case display name from an email local-part."""
    if not email or "@" not in email:
        return ""
    local_part = email.split("@", 1)[0]
    cleaned = re.sub(r"[._\-+]+", " ", local_part)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return format_proper_name(cleaned)


def _parse_batch_uuid_list(raw_ids: object) -> list[UUID]:
    """Parse a JSON list of UUID strings safely."""
    if not isinstance(raw_ids, list):
        return []
    parsed: list[UUID] = []
    seen: set[UUID] = set()
    for item in raw_ids:
        try:
            uid = UUID(str(item))
        except (TypeError, ValueError):
            continue
        if uid not in seen:
            seen.add(uid)
            parsed.append(uid)
    return parsed


def generate_login_pin() -> str:
    """Generate a cryptographically random 4-digit PIN (1000-9999)."""
    return str(1000 + secrets.randbelow(9000))


def extract_last10_digits(raw_phone: str) -> str:
    """Strip +, spaces, country code, and leading zeros to extract the 10-digit mobile core."""
    digits = re.sub(r"\D", "", raw_phone.strip())
    if not digits:
        raise InvalidPhoneError("Phone number is required")
    if len(digits) < 10:
        raise InvalidPhoneError("Enter a valid 10-digit mobile number or +91 format")
    return digits[-10:]


def _phones_match_last10(candidate: str | None, target_last10: str) -> bool:
    """Compare clean last 10 digits so 9352954012, +919352954012, and +91 9352954012 match."""
    if not candidate:
        return False
    digits = re.sub(r"\D", "", candidate)
    return len(digits) >= 10 and digits[-10:] == target_last10


def _is_postgres_session(session: AsyncSession) -> bool:
    """Return True when the SQLAlchemy AsyncSession is bound to PostgreSQL."""
    bind = getattr(session, "bind", None)
    dialect = getattr(bind, "dialect", None) if bind is not None else None
    return getattr(dialect, "name", "") == "postgresql"


def normalize_phone_e164(raw_phone: str) -> str:
    """Normalize a 10-digit Indian mobile number or +E.164 phone number."""
    digits = re.sub(r"[^\d+]", "", raw_phone.strip())
    if not digits:
        raise InvalidPhoneError("Phone number is required")
    if digits.startswith("0") and len(digits) == 11:
        digits = digits[1:]
    if not digits.startswith("+"):
        if len(digits) == 10:
            digits = f"+91{digits}"
        elif len(digits) == 12 and digits.startswith("91"):
            digits = f"+{digits}"
        else:
            digits = f"+{digits}"
    if not _PHONE_RE.match(digits):
        raise InvalidPhoneError("Enter a valid 10-digit mobile number or +91 format")
    return digits


@dataclass(frozen=True, slots=True)
class StaffMemberRecord:
    id: UUID
    user_id: UUID | None
    full_name: str
    email: str
    phone_e164: str
    role: str
    status: str
    assigned_batch_ids: list[UUID] = field(default_factory=list)
    login_pin: str = ""
    auth_ready: bool = False


@dataclass(frozen=True, slots=True)
class StaffPinAuthRecord:
    user_id: UUID
    full_name: str
    email: str
    phone_e164: str


@dataclass(frozen=True, slots=True)
class PublicInviteContextRecord:
    institute_id: UUID
    institute_name: str
    invited_email: str
    full_name: str
    role: str
    status: str


@dataclass(frozen=True, slots=True)
class BatchRecord:
    id: UUID
    institute_id: UUID
    name: str
    subject: str
    schedule_text: str
    teacher_user_id: UUID | None
    teacher_name: str
    student_count: int
    monthly_fee: float | None = None


@dataclass(frozen=True, slots=True)
class StudentRecord:
    id: UUID
    institute_id: UUID
    full_name: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    roll_number: str
    batch_ids: list[UUID]
    login_pin: str = ""
    course: str = ""
    monthly_fee: float | None = None
    attendance_percentage: int | None = None
    attendance_present: int = 0
    attendance_total: int = 0


@dataclass(frozen=True, slots=True)
class AttendanceEntryRecord:
    student_id: UUID
    full_name: str
    roll_number: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    status: str


@dataclass(frozen=True, slots=True)
class TestMarkRecord:
    student_id: UUID
    student_name: str
    roll_number: str
    marks_obtained: float
    remarks: str


@dataclass(frozen=True, slots=True)
class TestRecord:
    id: UUID
    batch_id: UUID
    title: str
    subject: str
    test_date: date
    max_marks: float
    marks: list[TestMarkRecord]


@dataclass(frozen=True, slots=True)
class NoticeRecord:
    id: UUID
    institute_id: UUID
    batch_id: UUID | None
    batch_name: str
    title: str
    message: str
    priority: str
    is_active: bool
    created_by_name: str
    created_at: datetime


@dataclass(frozen=True, slots=True)
class StudyMaterialRecord:
    id: UUID
    batch_id: UUID
    title: str
    material_type: str
    description: str
    resource_url: str
    created_at: datetime


async def accept_pending_staff_invites(
    session: AsyncSession,
    *,
    user_id: UUID,
    email: str | None,
    user_full_name: str | None = None,
) -> None:
    """Convert matching pending staff invites into active memberships and assign batches."""
    if not email or not email.strip():
        return
    normalized_email = email.strip().lower()
    now = datetime.now(UTC)

    fallback_name = format_proper_name(user_full_name) or derive_name_from_email(normalized_email)
    # Backfill blank display_name or email on existing memberships (e.g. legacy owner records)
    own_memberships = (
        await session.execute(
            select(InstituteMembership).where(
                InstituteMembership.user_id == user_id,
                InstituteMembership.is_active.is_(True),
            )
        )
    ).scalars().all()
    for membership in own_memberships:
        if not isinstance(membership, InstituteMembership):
            continue
        if not membership.email:
            membership.email = normalized_email
            membership.updated_at = now
        if not membership.display_name.strip() and fallback_name:
            membership.display_name = fallback_name
            membership.updated_at = now

    stmt = select(StaffInvite).where(
        func.lower(StaffInvite.email) == normalized_email,
        StaffInvite.status == "pending",
    )
    invites = (await session.execute(stmt)).scalars().all()
    if not invites:
        await session.flush()
        return

    for invite in invites:
        resolved_name = format_proper_name(invite.full_name) or fallback_name
        existing_stmt = select(InstituteMembership).where(
            InstituteMembership.institute_id == invite.institute_id,
            or_(
                InstituteMembership.user_id == user_id,
                func.lower(InstituteMembership.email) == normalized_email,
            ),
        )
        existing = (await session.execute(existing_stmt)).scalars().first()
        old_user_id = existing.user_id if existing is not None else None
        if existing is None:
            session.add(
                InstituteMembership(
                    id=uuid4(),
                    institute_id=invite.institute_id,
                    user_id=user_id,
                    role=invite.role,
                    display_name=resolved_name,
                    email=normalized_email,
                    phone_e164=invite.phone_e164,
                    login_pin=invite.login_pin,
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                )
            )
        else:
            existing.user_id = user_id
            existing.is_active = True
            existing.role = invite.role
            if resolved_name:
                existing.display_name = resolved_name
            existing.email = normalized_email
            if invite.phone_e164 and not existing.phone_e164:
                existing.phone_e164 = invite.phone_e164
            if invite.login_pin and not existing.login_pin:
                existing.login_pin = invite.login_pin
            existing.updated_at = now

        assigned_batch_ids = _parse_batch_uuid_list(invite.assigned_batch_ids)
        if assigned_batch_ids or (old_user_id is not None and old_user_id != user_id):
            await session.execute(
                text("SELECT set_config('app.institute_id', :iid, true)"),
                {"iid": str(invite.institute_id)},
            )
            try:
                if old_user_id is not None and old_user_id != user_id:
                    prior_batches = (
                        await session.execute(
                            select(Batch).where(
                                Batch.institute_id == invite.institute_id,
                                Batch.teacher_user_id == old_user_id,
                            )
                        )
                    ).scalars().all()
                    for batch in prior_batches:
                        batch.teacher_user_id = user_id
                        batch.teacher_name = resolved_name
                        batch.updated_at = now
                if assigned_batch_ids:
                    batches_to_assign = (
                        await session.execute(
                            select(Batch).where(
                                Batch.institute_id == invite.institute_id,
                                Batch.is_active.is_(True),
                                Batch.id.in_(assigned_batch_ids),
                            )
                        )
                    ).scalars().all()
                    for batch in batches_to_assign:
                        batch.teacher_user_id = user_id
                        batch.teacher_name = resolved_name
                        batch.updated_at = now
            finally:
                await session.execute(text("SELECT set_config('app.institute_id', '', true)"))

        invite.status = "accepted"
        invite.updated_at = now
    await session.flush()


async def get_public_invite_context(
    session: AsyncSession,
    *,
    institute_id: UUID,
    email: str | None = None,
) -> PublicInviteContextRecord:
    """Fetch public institute name and optional invite metadata for teacher onboarding signup."""
    normalized_email = email.strip().lower() if email else ""
    await session.execute(
        text("SELECT set_config('app.public_invite_institute_id', :iid, true)"),
        {"iid": str(institute_id)},
    )
    if normalized_email:
        await session.execute(
            text("SELECT set_config('app.user_email', :uemail, true)"),
            {"uemail": normalized_email},
        )
    try:
        institute = (
            await session.execute(
                select(Institute).where(Institute.id == institute_id, Institute.is_active.is_(True))
            )
        ).scalar_one_or_none()
        if institute is None:
            raise NotFoundError("Institute not found")

        invite: StaffInvite | None = None
        if normalized_email:
            invite = (
                await session.execute(
                    select(StaffInvite)
                    .where(
                        StaffInvite.institute_id == institute_id,
                        func.lower(StaffInvite.email) == normalized_email,
                    )
                    .order_by(StaffInvite.created_at.desc())
                )
            ).scalars().first()

        return PublicInviteContextRecord(
            institute_id=institute.id,
            institute_name=institute.name,
            invited_email=normalized_email,
            full_name=format_proper_name(invite.full_name) if invite else "",
            role=invite.role if invite else "faculty",
            status=invite.status if invite else "open",
        )
    finally:
        await session.execute(text("SELECT set_config('app.public_invite_institute_id', '', true)"))
        if normalized_email:
            await session.execute(text("SELECT set_config('app.user_email', '', true)"))


async def list_institute_staff(
    session: AsyncSession,
    institute_id: UUID,
) -> list[StaffMemberRecord]:
    """Return active staff memberships plus pending staff invites for an institute."""
    members_stmt = (
        select(InstituteMembership)
        .where(
            InstituteMembership.institute_id == institute_id,
            InstituteMembership.is_active.is_(True),
        )
        .order_by(InstituteMembership.created_at.asc())
    )
    members = (await session.execute(members_stmt)).scalars().all()

    invites_stmt = (
        select(StaffInvite)
        .where(
            StaffInvite.institute_id == institute_id,
            StaffInvite.status == "pending",
        )
        .order_by(StaffInvite.created_at.desc())
    )
    invites = (await session.execute(invites_stmt)).scalars().all()
    backfilled = False
    for inv in invites:
        if not inv.login_pin or not re.fullmatch(r"\d{4}", inv.login_pin):
            inv.login_pin = generate_login_pin()
            backfilled = True
    if backfilled:
        await session.flush()

    active_batches_stmt = select(Batch.id, Batch.teacher_user_id).where(
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
        Batch.teacher_user_id.is_not(None),
    )
    teacher_batches: dict[UUID, list[UUID]] = {}
    for batch_id, teacher_uid in (await session.execute(active_batches_stmt)).all():
        if teacher_uid is not None:
            teacher_batches.setdefault(teacher_uid, []).append(batch_id)

    results: list[StaffMemberRecord] = [
        StaffMemberRecord(
            id=m.id,
            user_id=m.user_id,
            full_name=(
                format_proper_name(m.display_name)
                or derive_name_from_email(m.email)
                or ("Institute Owner" if m.role == "owner" else "Staff Member")
            ),
            email=m.email,
            phone_e164=getattr(m, "phone_e164", "") or "",
            role=m.role,
            status="active",
            assigned_batch_ids=teacher_batches.get(m.user_id, []),
            login_pin=getattr(m, "login_pin", "") or "",
            auth_ready=True,
        )
        for m in members
    ]
    for inv in invites:
        results.append(
            StaffMemberRecord(
                id=inv.id,
                user_id=None,
                full_name=format_proper_name(inv.full_name) or derive_name_from_email(inv.email),
                email=inv.email,
                phone_e164=inv.phone_e164,
                role=inv.role,
                status="pending",
                assigned_batch_ids=_parse_batch_uuid_list(inv.assigned_batch_ids),
                login_pin=inv.login_pin,
                auth_ready=False,
            )
        )
    return results


async def create_staff_invite(
    session: AsyncSession,
    *,
    institute_id: UUID,
    invited_by_user_id: UUID,
    full_name: str,
    email: str,
    phone_raw: str = "",
    role: str = "faculty",
    batch_ids: list[UUID] | None = None,
    auth_user_id: UUID | None = None,
    login_pin: str | None = None,
) -> StaffMemberRecord:
    """Create a staff invite and activate membership immediately when auth user is ready."""
    normalized_email = email.strip().lower()
    normalized_phone = normalize_phone_e164(phone_raw) if phone_raw.strip() else ""
    formatted_name = format_proper_name(full_name) or derive_name_from_email(normalized_email)
    resolved_pin = (
        login_pin.strip()
        if login_pin and re.fullmatch(r"\d{4}", login_pin.strip())
        else generate_login_pin()
    )

    valid_batch_ids: list[UUID] = []
    if batch_ids:
        unique_ids = list(dict.fromkeys(batch_ids))
        matched_batches = (
            await session.execute(
                select(Batch.id).where(
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                    Batch.id.in_(unique_ids),
                )
            )
        ).scalars().all()
        matched_set = set(matched_batches)
        valid_batch_ids = [bid for bid in unique_ids if bid in matched_set]

    now = datetime.now(UTC)

    if auth_user_id is not None:
        existing_member = (
            await session.execute(
                select(InstituteMembership).where(
                    InstituteMembership.institute_id == institute_id,
                    InstituteMembership.user_id == auth_user_id,
                )
            )
        ).scalar_one_or_none()
        if existing_member is not None and existing_member.is_active:
            raise ConflictError("This teacher is already active in the institute.")

        if existing_member is None:
            member = InstituteMembership(
                id=uuid4(),
                institute_id=institute_id,
                user_id=auth_user_id,
                role=role,
                display_name=formatted_name,
                email=normalized_email,
                phone_e164=normalized_phone,
                login_pin=resolved_pin,
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            session.add(member)
        else:
            existing_member.is_active = True
            existing_member.role = role
            existing_member.display_name = formatted_name
            existing_member.email = normalized_email
            existing_member.phone_e164 = normalized_phone
            existing_member.login_pin = resolved_pin
            existing_member.updated_at = now
            member = existing_member

        if valid_batch_ids:
            batches_to_assign = (
                await session.execute(
                    select(Batch).where(
                        Batch.institute_id == institute_id,
                        Batch.is_active.is_(True),
                        Batch.id.in_(valid_batch_ids),
                    )
                )
            ).scalars().all()
            for batch in batches_to_assign:
                batch.teacher_user_id = auth_user_id
                batch.teacher_name = formatted_name
                batch.updated_at = now

        existing_invite = (
            await session.execute(
                select(StaffInvite).where(
                    StaffInvite.institute_id == institute_id,
                    func.lower(StaffInvite.email) == normalized_email,
                )
            )
        ).scalar_one_or_none()
        if existing_invite is None:
            session.add(
                StaffInvite(
                    id=uuid4(),
                    institute_id=institute_id,
                    full_name=formatted_name,
                    email=normalized_email,
                    phone_e164=normalized_phone,
                    role=role,
                    status="accepted",
                    login_pin=resolved_pin,
                    assigned_batch_ids=[str(bid) for bid in valid_batch_ids],
                    invited_by_user_id=invited_by_user_id,
                    created_at=now,
                    updated_at=now,
                )
            )
        else:
            existing_invite.full_name = formatted_name
            existing_invite.phone_e164 = normalized_phone
            existing_invite.role = role
            existing_invite.status = "accepted"
            existing_invite.login_pin = resolved_pin
            existing_invite.assigned_batch_ids = [str(bid) for bid in valid_batch_ids]
            existing_invite.updated_at = now

        await session.flush()
        return StaffMemberRecord(
            id=member.id,
            user_id=auth_user_id,
            full_name=formatted_name,
            email=normalized_email,
            phone_e164=normalized_phone,
            role=role,
            status="active",
            assigned_batch_ids=valid_batch_ids,
            login_pin=resolved_pin,
            auth_ready=True,
        )

    invite = StaffInvite(
        id=uuid4(),
        institute_id=institute_id,
        full_name=formatted_name,
        email=normalized_email,
        phone_e164=normalized_phone,
        role=role,
        status="pending",
        login_pin=resolved_pin,
        assigned_batch_ids=[str(bid) for bid in valid_batch_ids],
        invited_by_user_id=invited_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(invite)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise ConflictError("A teacher with this email has already been invited.") from exc

    return StaffMemberRecord(
        id=invite.id,
        user_id=None,
        full_name=invite.full_name,
        email=invite.email,
        phone_e164=invite.phone_e164,
        role=invite.role,
        status=invite.status,
        assigned_batch_ids=valid_batch_ids,
        login_pin=invite.login_pin,
        auth_ready=False,
    )


async def authenticate_staff_by_pin(
    session: AsyncSession,
    *,
    phone_raw: str,
    pin: str,
) -> StaffPinAuthRecord:
    """Authenticate an invited/active teacher via WhatsApp mobile number + 4-digit PIN."""
    cleaned_pin = pin.strip()
    if not re.fullmatch(r"\d{4}", cleaned_pin):
        raise InvalidCredentialsError("Please enter a valid 4-digit PIN.")

    target_last10 = extract_last10_digits(phone_raw)
    phone_e164 = normalize_phone_e164(phone_raw)

    if _is_postgres_session(session):
        rpc_stmt = text(
            "SELECT user_id, full_name, email, phone_e164 "
            "FROM verify_staff_pin_login(:phone, :pin)"
        )
        rpc_row = (
            await session.execute(rpc_stmt, {"phone": phone_raw.strip(), "pin": cleaned_pin})
        ).first()
        if rpc_row is None:
            raise InvalidCredentialsError(
                "Invalid mobile number or 4-digit Teacher PIN. Please verify with your institute owner."
            )
        return StaffPinAuthRecord(
            user_id=rpc_row.user_id,
            full_name=(
                format_proper_name(str(rpc_row.full_name))
                or derive_name_from_email(str(rpc_row.email))
                or "Teacher"
            ),
            email=str(rpc_row.email),
            phone_e164=str(rpc_row.phone_e164 or phone_e164),
        )

    now = datetime.now(UTC)

    # 1. Check active memberships matching last 10 digits + PIN
    members = (
        await session.execute(
            select(InstituteMembership)
            .where(
                InstituteMembership.is_active.is_(True),
                InstituteMembership.phone_e164 != "",
            )
            .order_by(InstituteMembership.created_at.asc())
        )
    ).scalars().all()
    matching_members = [
        m for m in members if _phones_match_last10(m.phone_e164, target_last10)
    ]
    member = next(
        (
            m
            for m in matching_members
            if m.login_pin and hmac.compare_digest(m.login_pin, cleaned_pin)
        ),
        matching_members[0] if matching_members else None,
    )
    if (
        member is not None
        and member.login_pin
        and hmac.compare_digest(member.login_pin, cleaned_pin)
    ):
        resolved_name = (
            format_proper_name(member.display_name)
            or derive_name_from_email(member.email)
            or "Teacher"
        )
        return StaffPinAuthRecord(
            user_id=member.user_id,
            full_name=resolved_name,
            email=member.email,
            phone_e164=member.phone_e164 or phone_e164,
        )

    # 2. Check staff_invites matching last 10 digits + PIN and activate membership
    invites = (
        await session.execute(
            select(StaffInvite)
            .where(StaffInvite.phone_e164 != "")
            .order_by(StaffInvite.created_at.asc())
        )
    ).scalars().all()
    matching_invites = [
        inv
        for inv in invites
        if _phones_match_last10(inv.phone_e164, target_last10)
        and inv.login_pin
        and hmac.compare_digest(inv.login_pin, cleaned_pin)
    ]
    if not matching_invites:
        raise InvalidCredentialsError(
            "Invalid mobile number or 4-digit Teacher PIN. Please verify with your institute owner."
        )

    primary = matching_invites[0]
    resolved_user_id = member.user_id if member is not None else primary.id
    resolved_name = (
        format_proper_name(primary.full_name)
        or derive_name_from_email(primary.email)
        or "Teacher"
    )

    for inv in matching_invites:
        existing_m = (
            await session.execute(
                select(InstituteMembership).where(
                    InstituteMembership.institute_id == inv.institute_id,
                    or_(
                        InstituteMembership.user_id == resolved_user_id,
                        func.lower(InstituteMembership.email) == inv.email.lower(),
                    ),
                )
            )
        ).scalars().first()
        if existing_m is None:
            session.add(
                InstituteMembership(
                    id=uuid4(),
                    institute_id=inv.institute_id,
                    user_id=resolved_user_id,
                    role=inv.role,
                    display_name=resolved_name,
                    email=inv.email,
                    phone_e164=phone_e164,
                    login_pin=inv.login_pin,
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                )
            )
        else:
            resolved_user_id = existing_m.user_id
            existing_m.is_active = True
            existing_m.role = inv.role
            existing_m.phone_e164 = phone_e164
            existing_m.login_pin = inv.login_pin
            if resolved_name:
                existing_m.display_name = resolved_name
            existing_m.updated_at = now

        assigned_batch_ids = _parse_batch_uuid_list(inv.assigned_batch_ids)
        if assigned_batch_ids:
            await session.execute(
                text("SELECT set_config('app.institute_id', :iid, true)"),
                {"iid": str(inv.institute_id)},
            )
            try:
                batches_to_assign = (
                    await session.execute(
                        select(Batch).where(
                            Batch.institute_id == inv.institute_id,
                            Batch.is_active.is_(True),
                            Batch.id.in_(assigned_batch_ids),
                        )
                    )
                ).scalars().all()
                for batch in batches_to_assign:
                    batch.teacher_user_id = resolved_user_id
                    batch.teacher_name = resolved_name
                    batch.updated_at = now
            finally:
                await session.execute(text("SELECT set_config('app.institute_id', '', true)"))

        inv.status = "accepted"
        inv.updated_at = now

    await session.flush()
    return StaffPinAuthRecord(
        user_id=resolved_user_id,
        full_name=resolved_name,
        email=primary.email,
        phone_e164=phone_e164,
    )


async def update_staff_member(
    session: AsyncSession,
    *,
    institute_id: UUID,
    staff_id: UUID,
    full_name: str | None = None,
    phone_raw: str | None = None,
    role: str | None = None,
    batch_ids: list[UUID] | None = None,
) -> StaffMemberRecord:
    """Update an active staff membership or pending staff invite and sync batch assignments."""
    now = datetime.now(UTC)
    member = (
        await session.execute(
            select(InstituteMembership).where(
                InstituteMembership.id == staff_id,
                InstituteMembership.institute_id == institute_id,
                InstituteMembership.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()

    if member is not None:
        if full_name is not None:
            formatted = format_proper_name(full_name)
            if formatted:
                member.display_name = formatted
        if role is not None and member.role != "owner":
            member.role = role
        member.updated_at = now

        resolved_name = (
            format_proper_name(member.display_name)
            or derive_name_from_email(member.email)
            or ("Institute Owner" if member.role == "owner" else "Staff Member")
        )

        if batch_ids is not None:
            unique_ids = list(dict.fromkeys(batch_ids))
            target_set = set(unique_ids)
            all_batches = (
                await session.execute(
                    select(Batch).where(
                        Batch.institute_id == institute_id,
                        Batch.is_active.is_(True),
                    )
                )
            ).scalars().all()
            for batch in all_batches:
                if batch.id in target_set:
                    batch.teacher_user_id = member.user_id
                    batch.teacher_name = resolved_name
                    batch.updated_at = now
                elif batch.teacher_user_id == member.user_id:
                    batch.teacher_user_id = None
                    batch.teacher_name = ""
                    batch.updated_at = now
        elif full_name is not None:
            assigned = (
                await session.execute(
                    select(Batch).where(
                        Batch.institute_id == institute_id,
                        Batch.is_active.is_(True),
                        Batch.teacher_user_id == member.user_id,
                    )
                )
            ).scalars().all()
            for batch in assigned:
                batch.teacher_name = resolved_name
                batch.updated_at = now

        await session.flush()
        assigned_ids = (
            await session.execute(
                select(Batch.id).where(
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                    Batch.teacher_user_id == member.user_id,
                )
            )
        ).scalars().all()
        return StaffMemberRecord(
            id=member.id,
            user_id=member.user_id,
            full_name=resolved_name,
            email=member.email,
            phone_e164="",
            role=member.role,
            status="active",
            assigned_batch_ids=list(assigned_ids),
        )

    invite = (
        await session.execute(
            select(StaffInvite).where(
                StaffInvite.id == staff_id,
                StaffInvite.institute_id == institute_id,
                StaffInvite.status == "pending",
            )
        )
    ).scalar_one_or_none()
    if invite is None:
        raise NotFoundError("Staff member or invite not found")

    if full_name is not None:
        formatted = format_proper_name(full_name)
        if formatted:
            invite.full_name = formatted
    if phone_raw is not None:
        invite.phone_e164 = normalize_phone_e164(phone_raw) if phone_raw.strip() else ""
    if role is not None:
        invite.role = role
    if batch_ids is not None:
        unique_ids = list(dict.fromkeys(batch_ids))
        matched = (
            await session.execute(
                select(Batch.id).where(
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                    Batch.id.in_(unique_ids),
                )
            )
        ).scalars().all()
        matched_set = set(matched)
        valid_ids = [bid for bid in unique_ids if bid in matched_set]
        invite.assigned_batch_ids = [str(bid) for bid in valid_ids]
    invite.updated_at = now
    await session.flush()

    return StaffMemberRecord(
        id=invite.id,
        user_id=None,
        full_name=format_proper_name(invite.full_name) or derive_name_from_email(invite.email),
        email=invite.email,
        phone_e164=invite.phone_e164,
        role=invite.role,
        status=invite.status,
        assigned_batch_ids=_parse_batch_uuid_list(invite.assigned_batch_ids),
    )


async def delete_staff_member(
    session: AsyncSession,
    *,
    institute_id: UUID,
    staff_id: UUID,
) -> None:
    """Deactivate an active non-owner staff member or revoke a pending invite."""
    now = datetime.now(UTC)
    member = (
        await session.execute(
            select(InstituteMembership).where(
                InstituteMembership.id == staff_id,
                InstituteMembership.institute_id == institute_id,
                InstituteMembership.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()

    if member is not None:
        if member.role == "owner":
            raise ValidationError("The institute owner cannot be removed.")
        member.is_active = False
        member.updated_at = now
        assigned = (
            await session.execute(
                select(Batch).where(
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                    Batch.teacher_user_id == member.user_id,
                )
            )
        ).scalars().all()
        for batch in assigned:
            batch.teacher_user_id = None
            batch.teacher_name = ""
            batch.updated_at = now
        await session.flush()
        return

    invite = (
        await session.execute(
            select(StaffInvite).where(
                StaffInvite.id == staff_id,
                StaffInvite.institute_id == institute_id,
                StaffInvite.status == "pending",
            )
        )
    ).scalar_one_or_none()
    if invite is None:
        raise NotFoundError("Staff member or invite not found")

    await session.delete(invite)
    await session.flush()


def _batch_to_record(batch: Batch, student_count: int) -> BatchRecord:
    return BatchRecord(
        id=batch.id,
        institute_id=batch.institute_id,
        name=batch.name,
        subject=batch.subject,
        schedule_text=batch.schedule_text,
        teacher_user_id=batch.teacher_user_id,
        teacher_name=format_proper_name(batch.teacher_name),
        student_count=student_count,
        monthly_fee=float(batch.monthly_fee) if batch.monthly_fee is not None else None,
    )


async def list_batches(
    session: AsyncSession,
    institute_id: UUID,
    *,
    teacher_user_id: UUID | None = None,
) -> list[BatchRecord]:
    """Return active batches in an institute (optionally filtered strictly by assigned teacher)."""
    stmt = (
        select(
            Batch,
            func.coalesce(func.count(BatchEnrollment.id), 0).label("student_count"),
        )
        .outerjoin(
            BatchEnrollment,
            (BatchEnrollment.batch_id == Batch.id) & (BatchEnrollment.institute_id == institute_id),
        )
        .where(Batch.institute_id == institute_id, Batch.is_active.is_(True))
    )
    if teacher_user_id is not None:
        stmt = stmt.where(Batch.teacher_user_id == teacher_user_id)
    stmt = stmt.group_by(Batch.id).order_by(Batch.created_at.asc())
    rows = (await session.execute(stmt)).all()
    return [_batch_to_record(batch, int(count)) for batch, count in rows]


async def create_batch(
    session: AsyncSession,
    *,
    institute_id: UUID,
    name: str,
    subject: str,
    schedule_text: str,
    teacher_user_id: UUID | None = None,
    teacher_name: str = "",
    monthly_fee: float | None = None,
) -> BatchRecord:
    """Create a new batch inside the institute."""
    now = datetime.now(UTC)
    batch = Batch(
        id=uuid4(),
        institute_id=institute_id,
        name=name.strip(),
        subject=subject.strip(),
        schedule_text=schedule_text.strip(),
        teacher_user_id=teacher_user_id,
        teacher_name=format_proper_name(teacher_name),
        monthly_fee=Decimal(str(monthly_fee)) if monthly_fee is not None else None,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    session.add(batch)
    await session.flush()
    return _batch_to_record(batch, 0)


async def update_batch_teacher(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    teacher_user_id: UUID | None,
    teacher_name: str,
) -> BatchRecord:
    """Assign or update the teacher for a batch."""
    return await update_batch(
        session,
        institute_id=institute_id,
        batch_id=batch_id,
        teacher_user_id=teacher_user_id,
        teacher_name=teacher_name,
        update_teacher=True,
    )


async def update_batch(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    name: str | None = None,
    subject: str | None = None,
    schedule_text: str | None = None,
    monthly_fee: float | None = None,
    update_monthly_fee: bool = False,
    teacher_user_id: UUID | None = None,
    teacher_name: str | None = None,
    update_teacher: bool = False,
) -> BatchRecord:
    """Update batch details, monthly fee, or assigned teacher."""
    batch = await _ensure_batch_exists(session, institute_id, batch_id)
    if name is not None:
        batch.name = name.strip()
    if subject is not None:
        batch.subject = subject.strip()
    if schedule_text is not None:
        batch.schedule_text = schedule_text.strip()
    if update_monthly_fee:
        batch.monthly_fee = Decimal(str(monthly_fee)) if monthly_fee is not None else None
    if update_teacher:
        batch.teacher_user_id = teacher_user_id
        batch.teacher_name = format_proper_name(teacher_name)
    batch.updated_at = datetime.now(UTC)
    await session.flush()

    count_stmt = select(func.count(BatchEnrollment.id)).where(BatchEnrollment.batch_id == batch.id)
    count_val = int((await session.execute(count_stmt)).scalar_one() or 0)
    return _batch_to_record(batch, count_val)


async def delete_batch(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
) -> None:
    """Soft-delete a batch and remove its enrollments."""
    batch = await _ensure_batch_exists(session, institute_id, batch_id)
    batch.is_active = False
    batch.updated_at = datetime.now(UTC)
    await session.execute(
        delete(BatchEnrollment).where(
            BatchEnrollment.institute_id == institute_id,
            BatchEnrollment.batch_id == batch_id,
        )
    )
    await session.flush()


async def _ensure_batch_exists(
    session: AsyncSession,
    institute_id: UUID,
    batch_id: UUID,
    *,
    teacher_user_id: UUID | None = None,
) -> Batch:
    stmt = select(Batch).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    if teacher_user_id is not None:
        stmt = stmt.where(Batch.teacher_user_id == teacher_user_id)
    batch = (await session.execute(stmt)).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch not found")
    return batch


async def list_students(
    session: AsyncSession,
    institute_id: UUID,
    *,
    teacher_user_id: UUID | None = None,
) -> list[StudentRecord]:
    """List active students in an institute, optionally restricted to a teacher's assigned batches."""
    assigned_batch_ids: list[UUID] | None = None
    enrolled_student_ids: list[UUID] | None = None
    if teacher_user_id is not None:
        assigned_batch_ids = list(
            (
                await session.execute(
                    select(Batch.id).where(
                        Batch.institute_id == institute_id,
                        Batch.is_active.is_(True),
                        Batch.teacher_user_id == teacher_user_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if not assigned_batch_ids:
            return []
        enrolled_student_ids = list(
            (
                await session.execute(
                    select(BatchEnrollment.student_id).where(
                        BatchEnrollment.institute_id == institute_id,
                        BatchEnrollment.batch_id.in_(assigned_batch_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        if not enrolled_student_ids:
            return []

    students_stmt = select(Student).where(
        Student.institute_id == institute_id,
        Student.is_active.is_(True),
    )
    if enrolled_student_ids is not None:
        students_stmt = students_stmt.where(Student.id.in_(enrolled_student_ids))
    students_stmt = students_stmt.order_by(Student.full_name.asc())
    students = (await session.execute(students_stmt)).scalars().all()
    if not students:
        return []

    backfilled = False
    for s in students:
        if not s.login_pin or not re.fullmatch(r"\d{4}", s.login_pin):
            s.login_pin = generate_login_pin()
            backfilled = True
    if backfilled:
        await session.flush()

    enroll_stmt = select(BatchEnrollment.student_id, BatchEnrollment.batch_id).where(
        BatchEnrollment.institute_id == institute_id
    )
    if assigned_batch_ids is not None:
        enroll_stmt = enroll_stmt.where(BatchEnrollment.batch_id.in_(assigned_batch_ids))
    batch_map: dict[UUID, list[UUID]] = {}
    for student_id, batch_id in (await session.execute(enroll_stmt)).all():
        batch_map.setdefault(student_id, []).append(batch_id)

    att_stmt = select(AttendanceRecord.student_id, AttendanceRecord.status).where(
        AttendanceRecord.institute_id == institute_id
    )
    if assigned_batch_ids is not None:
        att_stmt = att_stmt.where(AttendanceRecord.batch_id.in_(assigned_batch_ids))
    att_stats: dict[UUID, list[int]] = {}
    for student_id, status_val in (await session.execute(att_stmt)).all():
        counts = att_stats.setdefault(student_id, [0, 0])
        counts[1] += 1
        if status_val in ("present", "late"):
            counts[0] += 1

    records: list[StudentRecord] = []
    for s in students:
        present_cnt, total_cnt = att_stats.get(s.id, [0, 0])
        pct = round((present_cnt / total_cnt) * 100) if total_cnt > 0 else None
        records.append(
            StudentRecord(
                id=s.id,
                institute_id=s.institute_id,
                full_name=format_proper_name(s.full_name),
                phone_e164=s.phone_e164,
                parent_name=format_proper_name(s.parent_name),
                parent_phone_e164=s.parent_phone_e164,
                roll_number=s.roll_number,
                course=getattr(s, "course", "") or "",
                monthly_fee=(
                    float(s.monthly_fee)
                    if getattr(s, "monthly_fee", None) is not None
                    else None
                ),
                batch_ids=batch_map.get(s.id, []),
                login_pin=s.login_pin,
                attendance_percentage=pct,
                attendance_present=present_cnt,
                attendance_total=total_cnt,
            )
        )
    return records


async def create_student(
    session: AsyncSession,
    *,
    institute_id: UUID,
    full_name: str,
    phone_raw: str,
    parent_name: str = "",
    parent_phone_raw: str = "",
    roll_number: str = "",
    course: str = "",
    monthly_fee: float | None = None,
    batch_id: UUID | None = None,
) -> StudentRecord:
    """Create a student in the institute and optionally enroll them in a batch."""
    phone_e164 = normalize_phone_e164(phone_raw)
    parent_phone_e164 = normalize_phone_e164(parent_phone_raw) if parent_phone_raw.strip() else ""
    resolved_fee: Decimal | None = (
        Decimal(str(round(monthly_fee, 2))) if monthly_fee is not None else None
    )
    if batch_id is not None:
        batch_row = await _ensure_batch_exists(session, institute_id, batch_id)
        if resolved_fee is None and getattr(batch_row, "monthly_fee", None) is not None:
            resolved_fee = Decimal(str(round(float(batch_row.monthly_fee), 2)))

    now = datetime.now(UTC)
    login_pin = generate_login_pin()
    student = Student(
        id=uuid4(),
        institute_id=institute_id,
        full_name=format_proper_name(full_name),
        phone_e164=phone_e164,
        parent_name=format_proper_name(parent_name),
        parent_phone_e164=parent_phone_e164,
        roll_number=roll_number.strip(),
        course=course.strip(),
        monthly_fee=resolved_fee,
        login_pin=login_pin,
        user_id=None,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    session.add(student)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise ConflictError("A student with this mobile number is already registered.") from exc

    batch_ids: list[UUID] = []
    if batch_id is not None:
        session.add(
            BatchEnrollment(
                id=uuid4(),
                institute_id=institute_id,
                batch_id=batch_id,
                student_id=student.id,
                created_at=now,
            )
        )
        await session.flush()
        batch_ids.append(batch_id)

    return StudentRecord(
        id=student.id,
        institute_id=student.institute_id,
        full_name=student.full_name,
        phone_e164=student.phone_e164,
        parent_name=student.parent_name,
        parent_phone_e164=student.parent_phone_e164,
        roll_number=student.roll_number,
        course=student.course,
        monthly_fee=float(student.monthly_fee) if student.monthly_fee is not None else None,
        batch_ids=batch_ids,
        login_pin=student.login_pin,
    )


async def update_student(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_id: UUID,
    full_name: str | None = None,
    phone_raw: str | None = None,
    parent_name: str | None = None,
    parent_phone_raw: str | None = None,
    roll_number: str | None = None,
    course: str | None = None,
    monthly_fee: float | None = None,
    clear_monthly_fee: bool = False,
    batch_ids: list[UUID] | None = None,
    teacher_user_id: UUID | None = None,
) -> StudentRecord:
    """Update student profile fields and optionally replace batch enrollments."""
    student = (
        await session.execute(
            select(Student).where(
                Student.id == student_id,
                Student.institute_id == institute_id,
                Student.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")

    if teacher_user_id is not None:
        assigned_match = (
            await session.execute(
                select(BatchEnrollment.id)
                .join(Batch, Batch.id == BatchEnrollment.batch_id)
                .where(
                    BatchEnrollment.institute_id == institute_id,
                    BatchEnrollment.student_id == student_id,
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                    Batch.teacher_user_id == teacher_user_id,
                )
            )
        ).first()
        if assigned_match is None:
            raise NotFoundError("Student not found")

    now = datetime.now(UTC)
    if full_name is not None:
        student.full_name = format_proper_name(full_name)
    if phone_raw is not None:
        student.phone_e164 = normalize_phone_e164(phone_raw)
    if parent_name is not None:
        student.parent_name = format_proper_name(parent_name)
    if parent_phone_raw is not None:
        student.parent_phone_e164 = (
            normalize_phone_e164(parent_phone_raw) if parent_phone_raw.strip() else ""
        )
    if roll_number is not None:
        student.roll_number = roll_number.strip()
    if course is not None:
        student.course = course.strip()
    if clear_monthly_fee:
        student.monthly_fee = None
    elif monthly_fee is not None:
        student.monthly_fee = Decimal(str(round(monthly_fee, 2)))
    student.updated_at = now

    try:
        await session.flush()
    except IntegrityError as exc:
        raise ConflictError("A student with this mobile number is already registered.") from exc

    if batch_ids is not None:
        unique_ids = list(dict.fromkeys(batch_ids))
        for bid in unique_ids:
            await _ensure_batch_exists(session, institute_id, bid)
        await session.execute(
            delete(BatchEnrollment).where(
                BatchEnrollment.institute_id == institute_id,
                BatchEnrollment.student_id == student.id,
            )
        )
        for bid in unique_ids:
            session.add(
                BatchEnrollment(
                    id=uuid4(),
                    institute_id=institute_id,
                    batch_id=bid,
                    student_id=student.id,
                    created_at=now,
                )
            )
        await session.flush()

    final_batch_ids = list(
        (
            await session.execute(
                select(BatchEnrollment.batch_id).where(
                    BatchEnrollment.institute_id == institute_id,
                    BatchEnrollment.student_id == student.id,
                )
            )
        )
        .scalars()
        .all()
    )
    att_rows = (
        await session.execute(
            select(AttendanceRecord.status).where(
                AttendanceRecord.institute_id == institute_id,
                AttendanceRecord.student_id == student.id,
            )
        )
    ).scalars().all()
    total_cnt = len(att_rows)
    present_cnt = sum(1 for st in att_rows if st in ("present", "late"))
    pct = round((present_cnt / total_cnt) * 100) if total_cnt > 0 else None

    return StudentRecord(
        id=student.id,
        institute_id=student.institute_id,
        full_name=student.full_name,
        phone_e164=student.phone_e164,
        parent_name=student.parent_name,
        parent_phone_e164=student.parent_phone_e164,
        roll_number=student.roll_number,
        course=getattr(student, "course", "") or "",
        monthly_fee=(
            float(student.monthly_fee)
            if getattr(student, "monthly_fee", None) is not None
            else None
        ),
        batch_ids=final_batch_ids,
        login_pin=student.login_pin,
        attendance_percentage=pct,
        attendance_present=present_cnt,
        attendance_total=total_cnt,
    )


async def delete_student(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_id: UUID,
) -> None:
    """Soft-delete a student and remove their batch enrollments."""
    student = (
        await session.execute(
            select(Student).where(
                Student.id == student_id,
                Student.institute_id == institute_id,
                Student.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")

    student.is_active = False
    student.updated_at = datetime.now(UTC)
    await session.execute(
        delete(BatchEnrollment).where(
            BatchEnrollment.institute_id == institute_id,
            BatchEnrollment.student_id == student_id,
        )
    )
    await session.flush()


async def enroll_student_in_batch(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    student_id: UUID,
) -> None:
    """Enroll an existing student into an existing batch of the same institute."""
    batch = await _ensure_batch_exists(session, institute_id, batch_id)
    student_stmt = select(Student).where(
        Student.id == student_id,
        Student.institute_id == institute_id,
        Student.is_active.is_(True),
    )
    student = (await session.execute(student_stmt)).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")

    existing_stmt = select(BatchEnrollment).where(
        BatchEnrollment.batch_id == batch_id,
        BatchEnrollment.student_id == student_id,
    )
    if (await session.execute(existing_stmt)).scalar_one_or_none() is not None:
        return

    if student.monthly_fee is None and getattr(batch, "monthly_fee", None) is not None:
        student.monthly_fee = Decimal(str(round(float(batch.monthly_fee), 2)))

    session.add(
        BatchEnrollment(
            id=uuid4(),
            institute_id=institute_id,
            batch_id=batch_id,
            student_id=student_id,
            created_at=datetime.now(UTC),
        )
    )
    await session.flush()


async def list_batch_students(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    teacher_user_id: UUID | None = None,
) -> list[StudentRecord]:
    """List students enrolled in a batch."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    stmt = (
        select(Student)
        .join(BatchEnrollment, BatchEnrollment.student_id == Student.id)
        .where(
            BatchEnrollment.batch_id == batch_id,
            Student.institute_id == institute_id,
            Student.is_active.is_(True),
        )
        .order_by(Student.full_name.asc())
    )
    students = (await session.execute(stmt)).scalars().all()
    return [
        StudentRecord(
            id=s.id,
            institute_id=s.institute_id,
            full_name=s.full_name,
            phone_e164=s.phone_e164,
            parent_name=s.parent_name,
            parent_phone_e164=s.parent_phone_e164,
            roll_number=s.roll_number,
            batch_ids=[batch_id],
            login_pin=s.login_pin,
        )
        for s in students
    ]


async def get_batch_attendance(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    attendance_date: date,
    teacher_user_id: UUID | None = None,
) -> list[AttendanceEntryRecord]:
    """Return batch students with their saved status for a date via a single joined query."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    stmt = (
        select(
            Student,
            AttendanceRecord.status,
        )
        .join(
            BatchEnrollment,
            (BatchEnrollment.student_id == Student.id)
            & (BatchEnrollment.batch_id == batch_id)
            & (BatchEnrollment.institute_id == institute_id),
        )
        .outerjoin(
            AttendanceRecord,
            (AttendanceRecord.student_id == Student.id)
            & (AttendanceRecord.batch_id == batch_id)
            & (AttendanceRecord.attendance_date == attendance_date)
            & (AttendanceRecord.institute_id == institute_id),
        )
        .where(
            Student.institute_id == institute_id,
            Student.is_active.is_(True),
        )
        .order_by(Student.full_name.asc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        AttendanceEntryRecord(
            student_id=student.id,
            full_name=student.full_name,
            roll_number=student.roll_number,
            phone_e164=student.phone_e164,
            parent_name=student.parent_name,
            parent_phone_e164=student.parent_phone_e164,
            status=status if status is not None else "present",
        )
        for student, status in rows
    ]


async def save_batch_attendance(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    attendance_date: date,
    marked_by_user_id: UUID,
    entries: list[tuple[UUID, str]],
    teacher_user_id: UUID | None = None,
) -> list[AttendanceEntryRecord]:
    """Upsert attendance records for a batch on a single date."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    existing_stmt = select(AttendanceRecord).where(
        AttendanceRecord.institute_id == institute_id,
        AttendanceRecord.batch_id == batch_id,
        AttendanceRecord.attendance_date == attendance_date,
    )
    existing_by_student = {
        rec.student_id: rec for rec in (await session.execute(existing_stmt)).scalars().all()
    }

    now = datetime.now(UTC)
    for student_id, status_val in entries:
        current = existing_by_student.get(student_id)
        if current is not None:
            current.status = status_val
            current.marked_by_user_id = marked_by_user_id
            current.updated_at = now
        else:
            session.add(
                AttendanceRecord(
                    id=uuid4(),
                    institute_id=institute_id,
                    batch_id=batch_id,
                    student_id=student_id,
                    attendance_date=attendance_date,
                    status=status_val,
                    marked_by_user_id=marked_by_user_id,
                    created_at=now,
                    updated_at=now,
                )
            )
    await session.flush()
    return await get_batch_attendance(
        session,
        institute_id=institute_id,
        batch_id=batch_id,
        attendance_date=attendance_date,
    )


async def list_batch_tests(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    teacher_user_id: UUID | None = None,
) -> list[TestRecord]:
    """List tests and student marks for a batch."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    tests_stmt = (
        select(Test)
        .where(Test.institute_id == institute_id, Test.batch_id == batch_id)
        .order_by(Test.test_date.desc(), Test.created_at.desc())
    )
    tests = (await session.execute(tests_stmt)).scalars().all()
    if not tests:
        return []

    test_ids = [t.id for t in tests]
    marks_stmt = (
        select(TestMark, Student.full_name, Student.roll_number)
        .join(Student, Student.id == TestMark.student_id)
        .where(
            TestMark.test_id.in_(test_ids),
            TestMark.institute_id == institute_id,
            Student.institute_id == institute_id,
        )
        .order_by(Student.full_name.asc())
    )
    marks_by_test: dict[UUID, list[TestMarkRecord]] = {}
    for mark, student_name, roll_number in (await session.execute(marks_stmt)).all():
        marks_by_test.setdefault(mark.test_id, []).append(
            TestMarkRecord(
                student_id=mark.student_id,
                student_name=student_name,
                roll_number=roll_number,
                marks_obtained=float(mark.marks_obtained),
                remarks=mark.remarks,
            )
        )

    return [
        TestRecord(
            id=t.id,
            batch_id=t.batch_id,
            title=t.title,
            subject=getattr(t, "subject", "") or "",
            test_date=t.test_date,
            max_marks=float(t.max_marks),
            marks=marks_by_test.get(t.id, []),
        )
        for t in tests
    ]


async def create_test_with_marks(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    created_by_user_id: UUID,
    title: str,
    subject: str = "",
    test_date: date,
    max_marks: float,
    entries: list[tuple[UUID, float, str]],
    teacher_user_id: UUID | None = None,
) -> TestRecord:
    """Create a test for a batch and save student marks."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    now = datetime.now(UTC)
    test = Test(
        id=uuid4(),
        institute_id=institute_id,
        batch_id=batch_id,
        title=title.strip(),
        subject=subject.strip(),
        test_date=test_date,
        max_marks=Decimal(str(max_marks)),
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(test)
    await session.flush()

    for student_id, marks_obtained, remarks in entries:
        session.add(
            TestMark(
                id=uuid4(),
                institute_id=institute_id,
                test_id=test.id,
                student_id=student_id,
                marks_obtained=Decimal(str(marks_obtained)),
                remarks=remarks.strip(),
                created_at=now,
                updated_at=now,
            )
        )
    await session.flush()

    all_tests = await list_batch_tests(session, institute_id=institute_id, batch_id=batch_id)
    for item in all_tests:
        if item.id == test.id:
            return item
    return TestRecord(
        id=test.id,
        batch_id=test.batch_id,
        title=test.title,
        subject=test.subject,
        test_date=test.test_date,
        max_marks=float(test.max_marks),
        marks=[],
    )


async def list_batch_materials(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    teacher_user_id: UUID | None = None,
) -> list[StudyMaterialRecord]:
    """List notes, sample papers, and homework for a batch."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    stmt = (
        select(StudyMaterial)
        .where(StudyMaterial.institute_id == institute_id, StudyMaterial.batch_id == batch_id)
        .order_by(StudyMaterial.created_at.desc())
    )
    items = (await session.execute(stmt)).scalars().all()
    return [
        StudyMaterialRecord(
            id=m.id,
            batch_id=m.batch_id,
            title=m.title,
            material_type=m.material_type,
            description=m.description,
            resource_url=m.resource_url,
            created_at=m.created_at,
        )
        for m in items
    ]


async def create_study_material(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    created_by_user_id: UUID,
    title: str,
    material_type: str,
    description: str,
    resource_url: str,
    teacher_user_id: UUID | None = None,
) -> StudyMaterialRecord:
    """Create a study material item for a batch."""
    await _ensure_batch_exists(
        session,
        institute_id,
        batch_id,
        teacher_user_id=teacher_user_id,
    )
    now = datetime.now(UTC)
    item = StudyMaterial(
        id=uuid4(),
        institute_id=institute_id,
        batch_id=batch_id,
        title=title.strip(),
        material_type=material_type,
        description=description.strip(),
        resource_url=resource_url.strip(),
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(item)
    await session.flush()
    return StudyMaterialRecord(
        id=item.id,
        batch_id=item.batch_id,
        title=item.title,
        material_type=item.material_type,
        description=item.description,
        resource_url=item.resource_url,
        created_at=item.created_at,
    )


async def delete_study_material(
    session: AsyncSession,
    *,
    institute_id: UUID,
    material_id: UUID,
    teacher_user_id: UUID | None = None,
) -> None:
    """Delete a study material item owned by the institute (and assigned teacher if restricted)."""
    if teacher_user_id is not None:
        existing = (
            await session.execute(
                select(StudyMaterial).where(
                    StudyMaterial.id == material_id,
                    StudyMaterial.institute_id == institute_id,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            raise NotFoundError("Study material not found")
        await _ensure_batch_exists(
            session,
            institute_id,
            existing.batch_id,
            teacher_user_id=teacher_user_id,
        )
    stmt = delete(StudyMaterial).where(
        StudyMaterial.id == material_id,
        StudyMaterial.institute_id == institute_id,
    )
    res = await session.execute(stmt)
    if res.rowcount == 0:
        raise NotFoundError("Study material not found")


async def authenticate_student_by_pin(
    session: AsyncSession,
    *,
    phone_raw: str,
    pin: str,
) -> StudentRecord:
    """Verify a student/parent mobile number (last 10 digits) and 4-digit PIN."""
    cleaned_pin = pin.strip()
    if not re.fullmatch(r"\d{4}", cleaned_pin):
        raise InvalidCredentialsError("Please enter a valid 4-digit PIN.")

    target_last10 = extract_last10_digits(phone_raw)

    if _is_postgres_session(session):
        rpc_stmt = text(
            "SELECT id, institute_id, full_name, phone_e164, parent_name, "
            "parent_phone_e164, roll_number, course, login_pin "
            "FROM verify_student_pin_login(:phone, :pin)"
        )
        rpc_row = (
            await session.execute(rpc_stmt, {"phone": phone_raw.strip(), "pin": cleaned_pin})
        ).first()
        if rpc_row is None:
            raise InvalidCredentialsError(
                "Invalid mobile number or 4-digit PIN. "
                "Please check the login details shared by your institute."
            )
        return StudentRecord(
            id=rpc_row.id,
            institute_id=rpc_row.institute_id,
            full_name=format_proper_name(str(rpc_row.full_name)),
            phone_e164=str(rpc_row.phone_e164),
            parent_name=format_proper_name(str(rpc_row.parent_name)),
            parent_phone_e164=str(rpc_row.parent_phone_e164 or ""),
            roll_number=str(rpc_row.roll_number or ""),
            course=str(rpc_row.course or ""),
            batch_ids=[],
            login_pin=str(rpc_row.login_pin),
        )

    stmt = (
        select(Student)
        .where(Student.is_active.is_(True))
        .order_by(Student.created_at.asc())
    )
    rows = (await session.execute(stmt)).scalars().all()
    for row in rows:
        matches_phone = _phones_match_last10(row.phone_e164, target_last10) or (
            _phones_match_last10(row.parent_phone_e164, target_last10)
        )
        if matches_phone and row.login_pin and hmac.compare_digest(row.login_pin, cleaned_pin):
            return StudentRecord(
                id=row.id,
                institute_id=row.institute_id,
                full_name=format_proper_name(row.full_name),
                phone_e164=row.phone_e164,
                parent_name=format_proper_name(row.parent_name),
                parent_phone_e164=row.parent_phone_e164,
                roll_number=row.roll_number,
                course=getattr(row, "course", "") or "",
                batch_ids=[],
                login_pin=row.login_pin,
            )

    raise InvalidCredentialsError(
        "Invalid mobile number or 4-digit PIN. "
        "Please check the login details shared by your institute."
    )


async def get_student_overview(
    session: AsyncSession,
    *,
    user_id: UUID,
    phone_e164: str | None,
    institute_id: UUID | None = None,
    student_id: UUID | None = None,
) -> dict[str, object]:
    """Build strictly isolated student dashboard overview for the authenticated student."""
    if student_id is not None:
        identity_filter = Student.id == student_id
    else:
        filters = [Student.id == user_id, Student.user_id == user_id]
        if phone_e164:
            filters.append(Student.phone_e164 == phone_e164)
        identity_filter = or_(*filters)

    student_conditions = [Student.is_active.is_(True), identity_filter]
    if institute_id is not None:
        student_conditions.append(Student.institute_id == institute_id)

    students_stmt = select(Student).where(*student_conditions).order_by(Student.created_at.asc())
    student_rows = (await session.execute(students_stmt)).scalars().all()

    id_matched = [s for s in student_rows if s.id == user_id or s.user_id == user_id]
    if id_matched:
        student_rows = id_matched
    elif len(student_rows) > 1:
        primary_inst = student_rows[0].institute_id
        student_rows = [s for s in student_rows if s.institute_id == primary_inst]

    if not student_rows:
        return {
            "student_id": None,
            "institute_id": str(institute_id) if institute_id else None,
            "institute_name": "",
            "student_name": None,
            "phone_e164": phone_e164,
            "roll_number": "",
            "course": "",
            "parent_name": "",
            "parent_phone_e164": "",
            "login_pin": "",
            "attendance_summary": {
                "total_classes": 0,
                "present_count": 0,
                "late_count": 0,
                "absent_count": 0,
                "percentage": 0,
            },
            "batches": [],
            "marks": [],
            "materials": [],
            "fees": [],
            "practice_papers": [],
            "notices": [],
        }

    primary_student = student_rows[0]
    student_ids = [s.id for s in student_rows]
    institute_ids = list({s.institute_id for s in student_rows})

    inst_name_row = (
        await session.execute(
            select(Institute.name).where(Institute.id == primary_student.institute_id)
        )
    ).scalar_one_or_none()
    institute_name = str(inst_name_row) if inst_name_row else ""

    enroll_stmt = (
        select(Batch, Institute.name)
        .join(BatchEnrollment, BatchEnrollment.batch_id == Batch.id)
        .join(Institute, Institute.id == Batch.institute_id)
        .where(
            BatchEnrollment.student_id.in_(student_ids),
            BatchEnrollment.institute_id.in_(institute_ids),
            Batch.institute_id.in_(institute_ids),
            Batch.is_active.is_(True),
        )
        .order_by(Batch.name.asc())
    )
    batch_rows = (await session.execute(enroll_stmt)).all()
    batches = [
        {
            "id": str(b.id),
            "institute_name": inst_name,
            "name": b.name,
            "subject": b.subject,
            "schedule_text": b.schedule_text,
            "teacher_name": b.teacher_name,
        }
        for b, inst_name in batch_rows
    ]
    batch_ids = [b.id for b, _ in batch_rows]
    batch_name_map = {b.id: b.name for b, _ in batch_rows}

    att_stmt = select(AttendanceRecord).where(
        AttendanceRecord.student_id.in_(student_ids),
        AttendanceRecord.institute_id.in_(institute_ids),
    )
    att_rows = (await session.execute(att_stmt)).scalars().all()
    total_classes = len(att_rows)
    present_count = sum(1 for r in att_rows if r.status == "present")
    late_count = sum(1 for r in att_rows if r.status == "late")
    absent_count = sum(1 for r in att_rows if r.status == "absent")
    attended = present_count + late_count
    percentage = round((attended / total_classes) * 100) if total_classes > 0 else 0

    marks_stmt = (
        select(TestMark, Test)
        .join(Test, Test.id == TestMark.test_id)
        .where(
            TestMark.student_id.in_(student_ids),
            TestMark.institute_id.in_(institute_ids),
            Test.institute_id.in_(institute_ids),
        )
        .order_by(Test.test_date.desc(), Test.created_at.desc())
    )
    marks_list = []
    for mark, test in (await session.execute(marks_stmt)).all():
        max_m = float(test.max_marks)
        obt_m = float(mark.marks_obtained)
        pct = round((obt_m / max_m) * 100) if max_m > 0 else 0
        marks_list.append(
            {
                "test_id": str(test.id),
                "batch_id": str(test.batch_id),
                "batch_name": batch_name_map.get(test.batch_id, ""),
                "title": test.title,
                "subject": getattr(test, "subject", "") or "",
                "test_date": test.test_date.isoformat(),
                "marks_obtained": obt_m,
                "max_marks": max_m,
                "percentage": pct,
                "remarks": mark.remarks,
            }
        )

    materials_list = []
    if institute_ids:
        mat_batch_filter = (
            or_(StudyMaterial.batch_id.in_(batch_ids), StudyMaterial.batch_id.is_(None))
            if batch_ids
            else StudyMaterial.batch_id.is_(None)
        )
        mat_stmt = (
            select(StudyMaterial)
            .where(
                StudyMaterial.institute_id.in_(institute_ids),
                mat_batch_filter,
            )
            .order_by(StudyMaterial.created_at.desc())
        )
        for mat in (await session.execute(mat_stmt)).scalars().all():
            materials_list.append(
                {
                    "id": str(mat.id),
                    "batch_id": str(mat.batch_id),
                    "batch_name": batch_name_map.get(mat.batch_id, ""),
                    "title": mat.title,
                    "material_type": mat.material_type,
                    "description": mat.description,
                    "resource_url": mat.resource_url,
                    "created_at": mat.created_at.isoformat(),
                }
            )

    from coachingdesk.db.stage4_repo import (
        get_student_stage4_portal_data,
        list_academic_history,
    )

    fees_list, practice_papers_list = await get_student_stage4_portal_data(
        session,
        student_ids=student_ids,
        institute_ids=institute_ids,
        batch_ids=batch_ids,
        batch_name_map=batch_name_map,
    )
    academic_history_list: list[dict[str, object]] = []
    for inst_id_item in institute_ids:
        hist_records = await list_academic_history(
            session,
            institute_id=inst_id_item,
            student_id=primary_student.id,
        )
        for hr in hist_records:
            academic_history_list.append(
                {
                    "id": str(hr.id),
                    "institute_id": str(hr.institute_id),
                    "batch_id": str(hr.batch_id) if hr.batch_id else None,
                    "session_label": hr.session_label,
                    "old_batch_name": hr.old_batch_name,
                    "new_batch_name": hr.new_batch_name,
                    "archived_at": hr.archived_at.isoformat(),
                    "summary": hr.summary,
                }
            )

    notices_list = []
    if institute_ids:
        notice_batch_filter = (
            or_(Notice.batch_id.in_(batch_ids), Notice.batch_id.is_(None))
            if batch_ids
            else Notice.batch_id.is_(None)
        )
        notice_stmt = (
            select(Notice)
            .where(
                Notice.institute_id.in_(institute_ids),
                Notice.is_active.is_(True),
                notice_batch_filter,
            )
            .order_by(Notice.created_at.desc())
            .limit(20)
        )
        for n in (await session.execute(notice_stmt)).scalars().all():
            notices_list.append(
                {
                    "id": str(n.id),
                    "batch_id": str(n.batch_id) if n.batch_id else None,
                    "batch_name": batch_name_map.get(n.batch_id, "All Batches")
                    if n.batch_id
                    else "All Batches",
                    "title": n.title,
                    "message": n.message,
                    "priority": n.priority,
                    "created_by_name": n.created_by_name,
                    "created_at": n.created_at.isoformat(),
                }
            )

    return {
        "student_id": str(primary_student.id),
        "institute_id": str(primary_student.institute_id),
        "institute_name": institute_name,
        "student_name": format_proper_name(primary_student.full_name),
        "phone_e164": primary_student.phone_e164,
        "roll_number": primary_student.roll_number,
        "course": getattr(primary_student, "course", "") or "",
        "parent_name": format_proper_name(primary_student.parent_name),
        "parent_phone_e164": primary_student.parent_phone_e164,
        "login_pin": primary_student.login_pin,
        "attendance_summary": {
            "total_classes": total_classes,
            "present_count": present_count,
            "late_count": late_count,
            "absent_count": absent_count,
            "percentage": percentage,
        },
        "batches": batches,
        "marks": marks_list,
        "materials": materials_list,
        "fees": fees_list,
        "practice_papers": practice_papers_list,
        "notices": notices_list,
        "academic_history": academic_history_list,
    }


async def list_institute_notices(
    session: AsyncSession,
    *,
    institute_id: UUID,
    teacher_user_id: UUID | None = None,
) -> list[NoticeRecord]:
    """List active notices for an institute (filtered to assigned batches when in teacher mode)."""
    stmt = (
        select(Notice, Batch.name)
        .outerjoin(Batch, Batch.id == Notice.batch_id)
        .where(Notice.institute_id == institute_id, Notice.is_active.is_(True))
    )
    if teacher_user_id is not None:
        assigned_batch_ids = list(
            (
                await session.execute(
                    select(Batch.id).where(
                        Batch.institute_id == institute_id,
                        Batch.is_active.is_(True),
                        Batch.teacher_user_id == teacher_user_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if assigned_batch_ids:
            stmt = stmt.where(
                or_(Notice.batch_id.is_(None), Notice.batch_id.in_(assigned_batch_ids))
            )
        else:
            stmt = stmt.where(Notice.batch_id.is_(None))
    stmt = stmt.order_by(Notice.created_at.desc()).limit(50)
    rows = (await session.execute(stmt)).all()
    return [
        NoticeRecord(
            id=n.id,
            institute_id=n.institute_id,
            batch_id=n.batch_id,
            batch_name=batch_name or "All Batches",
            title=n.title,
            message=n.message,
            priority=n.priority,
            is_active=n.is_active,
            created_by_name=n.created_by_name,
            created_at=n.created_at,
        )
        for n, batch_name in rows
    ]


async def create_notice(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID | None,
    created_by_user_id: UUID,
    created_by_name: str,
    title: str,
    message: str,
    priority: str,
    teacher_user_id: UUID | None = None,
) -> NoticeRecord:
    """Publish a notice for all batches or a specific batch in an institute."""
    batch_name = "All Batches"
    if batch_id is not None:
        batch = await _ensure_batch_exists(
            session,
            institute_id,
            batch_id,
            teacher_user_id=teacher_user_id,
        )
        batch_name = batch.name

    now = datetime.now(UTC)
    notice = Notice(
        id=uuid4(),
        institute_id=institute_id,
        batch_id=batch_id,
        title=title.strip(),
        message=message.strip(),
        priority=priority,
        is_active=True,
        created_by_user_id=created_by_user_id,
        created_by_name=created_by_name.strip(),
        created_at=now,
        updated_at=now,
    )
    session.add(notice)
    await session.flush()
    return NoticeRecord(
        id=notice.id,
        institute_id=notice.institute_id,
        batch_id=notice.batch_id,
        batch_name=batch_name,
        title=notice.title,
        message=notice.message,
        priority=notice.priority,
        is_active=notice.is_active,
        created_by_name=notice.created_by_name,
        created_at=notice.created_at,
    )


async def delete_notice(
    session: AsyncSession,
    *,
    institute_id: UUID,
    notice_id: UUID,
    teacher_user_id: UUID | None = None,
) -> None:
    """Soft-delete (deactivate) a notice belonging to this institute."""
    notice = (
        await session.execute(
            select(Notice).where(
                Notice.id == notice_id,
                Notice.institute_id == institute_id,
                Notice.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if notice is None:
        raise NotFoundError("Notice not found in this institute.")
    if teacher_user_id is not None and notice.batch_id is not None:
        await _ensure_batch_exists(
            session,
            institute_id,
            notice.batch_id,
            teacher_user_id=teacher_user_id,
        )
    notice.is_active = False
    notice.updated_at = datetime.now(UTC)
    await session.flush()
