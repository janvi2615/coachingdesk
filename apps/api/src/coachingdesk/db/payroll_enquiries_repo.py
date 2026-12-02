"""Database operations for Owner-only staff attendance, payroll ledger, and admission enquiries."""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.db.models import (
    Batch,
    Enquiry,
    InstituteMembership,
    StaffAttendanceRecord,
    StaffCompensationProfile,
    StaffInvite,
    StaffPayrollRecord,
)
from coachingdesk.db.operations_repo import (
    NotFoundError,
    StaffMemberRecord,
    ValidationError,
    derive_name_from_email,
    format_proper_name,
    list_institute_staff,
    normalize_phone_e164,
)


@dataclass
class StaffDailyAttendanceRow:
    staff_id: UUID
    full_name: str
    role: str
    phone_e164: str
    attendance_date: date
    status: str | None
    classes_taken: int
    notes: str


@dataclass
class StaffPayrollRow:
    staff_id: UUID
    full_name: str
    role: str
    email: str
    phone_e164: str
    payroll_month: str
    days_in_month: int
    salary_type: str
    monthly_salary: float
    per_class_rate: float
    free_paid_leaves_per_month: int
    per_day_rate: float
    present_days: int
    absent_days: int
    half_days: int
    paid_leave_days: int
    classes_taken_total: int
    excess_absent_days: int
    base_salary: float
    deduction_amount: float
    advance_paid: float
    net_payable: float
    status: str
    paid_date: date | None
    payment_mode: str
    notes: str


@dataclass
class EnquiryRow:
    id: UUID
    institute_id: UUID
    student_name: str
    parent_phone: str
    class_level: str
    interested_batch_id: UUID | None
    interested_batch_name: str
    demo_date: date | None
    follow_up_date: date | None
    status: str
    notes: str
    created_at: datetime
    updated_at: datetime


def _parse_month_bounds(payroll_month: str) -> tuple[date, date, int]:
    parts = payroll_month.split("-")
    if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
        raise ValidationError("payroll_month must be in YYYY-MM format")
    year = int(parts[0])
    month = int(parts[1])
    if month < 1 or month > 12 or year < 2000 or year > 2100:
        raise ValidationError("payroll_month is out of valid range")
    days_in_month = calendar.monthrange(year, month)[1]
    start_date = date(year, month, 1)
    end_date = date(year, month, days_in_month)
    return start_date, end_date, days_in_month


async def _build_staff_candidate_ids_map(
    session: AsyncSession,
    *,
    institute_id: UUID,
    staff_members: list[StaffMemberRecord],
) -> dict[UUID, list[UUID]]:
    """Map each staff member's primary ID to all linked IDs (member.id, user_id, StaffInvite.id)."""
    invites_stmt = select(StaffInvite).where(
        StaffInvite.institute_id == institute_id,
        StaffInvite.role != "owner",
    )
    invites = (await session.execute(invites_stmt)).scalars().all()

    invites_by_email: dict[str, list[UUID]] = {}
    invites_by_phone: dict[str, list[UUID]] = {}
    for inv in invites:
        inv_email = (inv.email or "").strip().lower()
        if inv_email:
            invites_by_email.setdefault(inv_email, []).append(inv.id)
        inv_phone = _safe_normalize_phone(inv.phone_e164)
        if inv_phone:
            invites_by_phone.setdefault(inv_phone, []).append(inv.id)

    mapping: dict[UUID, list[UUID]] = {}
    for member in staff_members:
        ids: list[UUID] = [member.id]
        if member.user_id is not None and member.user_id not in ids:
            ids.append(member.user_id)
        m_email = (member.email or "").strip().lower()
        if m_email:
            for inv_id in invites_by_email.get(m_email, ()):
                if inv_id not in ids:
                    ids.append(inv_id)
        m_phone = _safe_normalize_phone(member.phone_e164)
        if m_phone:
            for inv_id in invites_by_phone.get(m_phone, ()):
                if inv_id not in ids:
                    ids.append(inv_id)
        mapping[member.id] = ids
    return mapping


async def get_staff_attendance_for_date(
    session: AsyncSession,
    *,
    institute_id: UUID,
    attendance_date: date,
) -> list[StaffDailyAttendanceRow]:
    staff_members = [
        m for m in await list_institute_staff(session, institute_id) if m.role != "owner"
    ]
    candidate_map = await _build_staff_candidate_ids_map(
        session,
        institute_id=institute_id,
        staff_members=staff_members,
    )
    records_stmt = (
        select(StaffAttendanceRecord)
        .where(
            StaffAttendanceRecord.institute_id == institute_id,
            StaffAttendanceRecord.attendance_date == attendance_date,
        )
        .order_by(StaffAttendanceRecord.updated_at.desc())
    )
    records = (await session.execute(records_stmt)).scalars().all()
    by_staff: dict[UUID, StaffAttendanceRecord] = {}
    for r in records:
        by_staff.setdefault(r.staff_id, r)

    rows: list[StaffDailyAttendanceRow] = []
    for member in staff_members:
        rec = next(
            (by_staff[cid] for cid in candidate_map.get(member.id, [member.id]) if cid in by_staff),
            None,
        )
        rows.append(
            StaffDailyAttendanceRow(
                staff_id=member.id,
                full_name=member.full_name,
                role=member.role,
                phone_e164=member.phone_e164,
                attendance_date=attendance_date,
                status=rec.status if rec else None,
                classes_taken=rec.classes_taken if rec else 1,
                notes=rec.notes if rec else "",
            )
        )
    return rows


async def upsert_staff_attendance(
    session: AsyncSession,
    *,
    institute_id: UUID,
    attendance_date: date,
    entries: list[dict[str, object]],
    marked_by_user_id: UUID | None,
) -> list[StaffDailyAttendanceRow]:
    staff_members = await list_institute_staff(session, institute_id)
    valid_staff_ids = {m.id for m in staff_members if m.role != "owner"}
    now = datetime.now(UTC)

    existing_stmt = select(StaffAttendanceRecord).where(
        StaffAttendanceRecord.institute_id == institute_id,
        StaffAttendanceRecord.attendance_date == attendance_date,
    )
    existing_rows = {
        r.staff_id: r for r in (await session.execute(existing_stmt)).scalars().all()
    }

    for entry in entries:
        staff_id = entry["staff_id"]
        if not isinstance(staff_id, UUID) or staff_id not in valid_staff_ids:
            raise NotFoundError("Staff member not found in this institute")
        att_status = str(entry["status"])
        classes_taken = int(entry.get("classes_taken", 1) or 0)
        if att_status in ("absent", "paid_leave"):
            classes_taken = 0
        notes = str(entry.get("notes", "") or "").strip()[:500]

        existing = existing_rows.get(staff_id)
        if existing is not None:
            existing.status = att_status
            existing.classes_taken = classes_taken
            existing.notes = notes
            existing.marked_by_user_id = marked_by_user_id
            existing.updated_at = now
        else:
            session.add(
                StaffAttendanceRecord(
                    id=uuid4(),
                    institute_id=institute_id,
                    staff_id=staff_id,
                    attendance_date=attendance_date,
                    status=att_status,
                    classes_taken=classes_taken,
                    notes=notes,
                    marked_by_user_id=marked_by_user_id,
                    created_at=now,
                    updated_at=now,
                )
            )

    await session.flush()
    return await get_staff_attendance_for_date(
        session,
        institute_id=institute_id,
        attendance_date=attendance_date,
    )


async def upsert_staff_compensation(
    session: AsyncSession,
    *,
    institute_id: UUID,
    staff_id: UUID,
    salary_type: str,
    monthly_salary: float,
    per_class_rate: float,
    free_paid_leaves_per_month: int,
) -> None:
    staff_members = await list_institute_staff(session, institute_id)
    if not any(m.id == staff_id and m.role != "owner" for m in staff_members):
        raise NotFoundError("Staff member not found in this institute")

    now = datetime.now(UTC)
    stmt = select(StaffCompensationProfile).where(
        StaffCompensationProfile.institute_id == institute_id,
        StaffCompensationProfile.staff_id == staff_id,
    )
    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing is not None:
        existing.salary_type = salary_type
        existing.monthly_salary = Decimal(str(round(monthly_salary, 2)))
        existing.per_class_rate = Decimal(str(round(per_class_rate, 2)))
        existing.free_paid_leaves_per_month = free_paid_leaves_per_month
        existing.updated_at = now
    else:
        session.add(
            StaffCompensationProfile(
                id=uuid4(),
                institute_id=institute_id,
                staff_id=staff_id,
                salary_type=salary_type,
                monthly_salary=Decimal(str(round(monthly_salary, 2))),
                per_class_rate=Decimal(str(round(per_class_rate, 2))),
                free_paid_leaves_per_month=free_paid_leaves_per_month,
                created_at=now,
                updated_at=now,
            )
        )
    await session.flush()


async def upsert_staff_payroll_record(
    session: AsyncSession,
    *,
    institute_id: UUID,
    staff_id: UUID,
    payroll_month: str,
    advance_paid: float | None = None,
    payroll_status: str | None = None,
    paid_date: date | None = None,
    payment_mode: str | None = None,
    notes: str | None = None,
    paid_by_user_id: UUID | None = None,
) -> None:
    _parse_month_bounds(payroll_month)
    staff_members = await list_institute_staff(session, institute_id)
    if not any(m.id == staff_id and m.role != "owner" for m in staff_members):
        raise NotFoundError("Staff member not found in this institute")

    now = datetime.now(UTC)
    stmt = select(StaffPayrollRecord).where(
        StaffPayrollRecord.institute_id == institute_id,
        StaffPayrollRecord.staff_id == staff_id,
        StaffPayrollRecord.payroll_month == payroll_month,
    )
    existing = (await session.execute(stmt)).scalar_one_or_none()

    if existing is None:
        resolved_status = payroll_status or "pending"
        resolved_paid_date = paid_date if paid_date is not None else (date.today() if resolved_status == "paid" else None)
        session.add(
            StaffPayrollRecord(
                id=uuid4(),
                institute_id=institute_id,
                staff_id=staff_id,
                payroll_month=payroll_month,
                advance_paid=Decimal(str(round(advance_paid or 0.0, 2))),
                status=resolved_status,
                paid_date=resolved_paid_date,
                payment_mode=(payment_mode or "").strip().lower(),
                notes=(notes or "").strip()[:500],
                paid_by_user_id=paid_by_user_id if resolved_status == "paid" else None,
                created_at=now,
                updated_at=now,
            )
        )
    else:
        if advance_paid is not None:
            existing.advance_paid = Decimal(str(round(advance_paid, 2)))
        if payroll_status is not None:
            existing.status = payroll_status
            if payroll_status == "paid":
                existing.paid_date = paid_date or existing.paid_date or date.today()
                existing.paid_by_user_id = paid_by_user_id
            else:
                existing.paid_date = None
                existing.paid_by_user_id = None
        elif paid_date is not None:
            existing.paid_date = paid_date
        if payment_mode is not None:
            existing.payment_mode = payment_mode.strip().lower()
        if notes is not None:
            existing.notes = notes.strip()[:500]
        existing.updated_at = now

    await session.flush()


def _compute_staff_payroll_row(
    *,
    staff_id: UUID,
    full_name: str,
    role: str,
    email: str,
    phone_e164: str,
    payroll_month: str,
    days_in_month: int,
    comp: StaffCompensationProfile | None,
    member_att: list[StaffAttendanceRecord],
    pay_rec: StaffPayrollRecord | None,
) -> StaffPayrollRow:
    salary_type = comp.salary_type if comp else "fixed_monthly"
    monthly_salary = float(comp.monthly_salary) if comp else 0.0
    per_class_rate = float(comp.per_class_rate) if comp else 0.0
    free_paid_leaves = int(comp.free_paid_leaves_per_month) if comp else 0

    present_days = sum(1 for a in member_att if a.status == "present")
    absent_days = sum(1 for a in member_att if a.status == "absent")
    half_days = sum(1 for a in member_att if a.status == "half_day")
    paid_leave_days = sum(1 for a in member_att if a.status == "paid_leave")
    classes_taken_total = sum(
        max(0, int(a.classes_taken))
        for a in member_att
        if a.status in ("present", "half_day")
    )

    per_day_rate = (
        round(monthly_salary / days_in_month, 2)
        if salary_type == "fixed_monthly" and days_in_month > 0
        else 0.0
    )
    excess_absent_days = max(0, absent_days - free_paid_leaves)

    if salary_type == "per_class":
        base_salary = round(classes_taken_total * per_class_rate, 2)
        deduction_amount = 0.0
    else:
        base_salary = round(monthly_salary, 2)
        deduction_units = float(excess_absent_days) + (float(half_days) * 0.5)
        deduction_amount = round(deduction_units * per_day_rate, 2)

    advance_paid = float(pay_rec.advance_paid) if pay_rec else 0.0
    net_payable = round(base_salary - deduction_amount - advance_paid, 2)

    return StaffPayrollRow(
        staff_id=staff_id,
        full_name=full_name,
        role=role,
        email=email,
        phone_e164=phone_e164,
        payroll_month=payroll_month,
        days_in_month=days_in_month,
        salary_type=salary_type,
        monthly_salary=monthly_salary,
        per_class_rate=per_class_rate,
        free_paid_leaves_per_month=free_paid_leaves,
        per_day_rate=per_day_rate,
        present_days=present_days,
        absent_days=absent_days,
        half_days=half_days,
        paid_leave_days=paid_leave_days,
        classes_taken_total=classes_taken_total,
        excess_absent_days=excess_absent_days,
        base_salary=base_salary,
        deduction_amount=deduction_amount,
        advance_paid=advance_paid,
        net_payable=net_payable,
        status=pay_rec.status if pay_rec else "pending",
        paid_date=pay_rec.paid_date if pay_rec else None,
        payment_mode=pay_rec.payment_mode if pay_rec else "",
        notes=pay_rec.notes if pay_rec else "",
    )


async def get_monthly_payroll_ledger(
    session: AsyncSession,
    *,
    institute_id: UUID,
    payroll_month: str,
) -> list[StaffPayrollRow]:
    start_date, end_date, days_in_month = _parse_month_bounds(payroll_month)
    staff_members = [
        m for m in await list_institute_staff(session, institute_id) if m.role != "owner"
    ]
    candidate_map = await _build_staff_candidate_ids_map(
        session,
        institute_id=institute_id,
        staff_members=staff_members,
    )

    comp_stmt = (
        select(StaffCompensationProfile)
        .where(StaffCompensationProfile.institute_id == institute_id)
        .order_by(StaffCompensationProfile.updated_at.desc())
    )
    comp_by_staff: dict[UUID, StaffCompensationProfile] = {}
    for c in (await session.execute(comp_stmt)).scalars().all():
        comp_by_staff.setdefault(c.staff_id, c)

    att_stmt = (
        select(StaffAttendanceRecord)
        .where(
            StaffAttendanceRecord.institute_id == institute_id,
            StaffAttendanceRecord.attendance_date >= start_date,
            StaffAttendanceRecord.attendance_date <= end_date,
        )
        .order_by(StaffAttendanceRecord.updated_at.desc())
    )
    att_rows = (await session.execute(att_stmt)).scalars().all()
    att_by_staff: dict[UUID, list[StaffAttendanceRecord]] = {}
    for row in att_rows:
        att_by_staff.setdefault(row.staff_id, []).append(row)

    pay_stmt = (
        select(StaffPayrollRecord)
        .where(
            StaffPayrollRecord.institute_id == institute_id,
            StaffPayrollRecord.payroll_month == payroll_month,
        )
        .order_by(StaffPayrollRecord.updated_at.desc())
    )
    pay_by_staff: dict[UUID, StaffPayrollRecord] = {}
    for p in (await session.execute(pay_stmt)).scalars().all():
        pay_by_staff.setdefault(p.staff_id, p)

    rows: list[StaffPayrollRow] = []
    for member in staff_members:
        cids = candidate_map.get(member.id, [member.id])
        comp = next((comp_by_staff[cid] for cid in cids if cid in comp_by_staff), None)
        pay_rec = next((pay_by_staff[cid] for cid in cids if cid in pay_by_staff), None)

        att_by_date: dict[date, StaffAttendanceRecord] = {}
        for cid in cids:
            for att_rec in att_by_staff.get(cid, ()):
                att_by_date.setdefault(att_rec.attendance_date, att_rec)

        rows.append(
            _compute_staff_payroll_row(
                staff_id=member.id,
                full_name=member.full_name,
                role=member.role,
                email=member.email,
                phone_e164=member.phone_e164,
                payroll_month=payroll_month,
                days_in_month=days_in_month,
                comp=comp,
                member_att=list(att_by_date.values()),
                pay_rec=pay_rec,
            )
        )
    return rows


def _safe_normalize_phone(raw_phone: str | None) -> str | None:
    if not raw_phone or not raw_phone.strip():
        return None
    try:
        return normalize_phone_e164(raw_phone)
    except Exception:
        return raw_phone.strip()


async def get_my_staff_payroll(
    session: AsyncSession,
    *,
    institute_id: UUID,
    user_id: UUID,
    payroll_month: str,
    user_email: str | None = None,
    user_phone: str | None = None,
    user_full_name: str | None = None,
) -> StaffPayrollRow:
    """Return ONLY the authenticated non-owner staff member's own monthly payroll row."""
    start_date, end_date, days_in_month = _parse_month_bounds(payroll_month)

    member_stmt = select(InstituteMembership).where(
        InstituteMembership.institute_id == institute_id,
        InstituteMembership.user_id == user_id,
        InstituteMembership.is_active.is_(True),
        InstituteMembership.role != "owner",
    )
    member = (await session.execute(member_stmt)).scalar_one_or_none()
    if member is None:
        raise NotFoundError("Staff profile not found for this institute")

    candidate_ids: set[UUID] = {user_id, member.id, member.user_id}

    emails = {
        e.strip().lower()
        for e in (user_email, member.email)
        if e and e.strip()
    }
    phones = {
        p
        for p in (
            _safe_normalize_phone(user_phone),
            _safe_normalize_phone(getattr(member, "phone_e164", "")),
        )
        if p
    }
    names = {
        n.strip().lower()
        for n in (user_full_name, member.display_name)
        if n and n.strip()
    }

    membership_clauses = [InstituteMembership.user_id == user_id]
    if emails:
        membership_clauses.append(func.lower(InstituteMembership.email).in_(emails))
    if phones:
        membership_clauses.append(InstituteMembership.phone_e164.in_(phones))
    if names:
        membership_clauses.append(func.lower(InstituteMembership.display_name).in_(names))

    matched_members_stmt = select(InstituteMembership).where(
        InstituteMembership.institute_id == institute_id,
        InstituteMembership.role != "owner",
        or_(*membership_clauses),
    )
    for m in (await session.execute(matched_members_stmt)).scalars().all():
        candidate_ids.add(m.id)
        candidate_ids.add(m.user_id)

    invite_clauses = []
    if emails:
        invite_clauses.append(func.lower(StaffInvite.email).in_(emails))
    if phones:
        invite_clauses.append(StaffInvite.phone_e164.in_(phones))
    if names:
        invite_clauses.append(func.lower(StaffInvite.full_name).in_(names))

    if invite_clauses:
        matched_invites_stmt = select(StaffInvite).where(
            StaffInvite.institute_id == institute_id,
            StaffInvite.role != "owner",
            or_(*invite_clauses),
        )
        for inv in (await session.execute(matched_invites_stmt)).scalars().all():
            candidate_ids.add(inv.id)

    id_list = list(candidate_ids)

    comp_stmt = (
        select(StaffCompensationProfile)
        .where(
            StaffCompensationProfile.institute_id == institute_id,
            StaffCompensationProfile.staff_id.in_(id_list),
        )
        .order_by(StaffCompensationProfile.updated_at.desc())
    )
    comp = (await session.execute(comp_stmt)).scalars().first()

    att_stmt = (
        select(StaffAttendanceRecord)
        .where(
            StaffAttendanceRecord.institute_id == institute_id,
            StaffAttendanceRecord.staff_id.in_(id_list),
            StaffAttendanceRecord.attendance_date >= start_date,
            StaffAttendanceRecord.attendance_date <= end_date,
        )
        .order_by(StaffAttendanceRecord.updated_at.desc())
    )
    att_by_date: dict[date, StaffAttendanceRecord] = {}
    for rec in (await session.execute(att_stmt)).scalars().all():
        att_by_date.setdefault(rec.attendance_date, rec)
    member_att = list(att_by_date.values())

    pay_stmt = (
        select(StaffPayrollRecord)
        .where(
            StaffPayrollRecord.institute_id == institute_id,
            StaffPayrollRecord.staff_id.in_(id_list),
            StaffPayrollRecord.payroll_month == payroll_month,
        )
        .order_by(StaffPayrollRecord.updated_at.desc())
    )
    pay_rec = (await session.execute(pay_stmt)).scalars().first()

    full_name = (
        format_proper_name(member.display_name)
        or derive_name_from_email(member.email)
        or "Staff Member"
    )
    return _compute_staff_payroll_row(
        staff_id=member.id,
        full_name=full_name,
        role=member.role,
        email=member.email,
        phone_e164=getattr(member, "phone_e164", "") or "",
        payroll_month=payroll_month,
        days_in_month=days_in_month,
        comp=comp,
        member_att=member_att,
        pay_rec=pay_rec,
    )


async def list_enquiries(
    session: AsyncSession,
    *,
    institute_id: UUID,
) -> list[EnquiryRow]:
    stmt = (
        select(Enquiry, Batch.name)
        .outerjoin(Batch, Enquiry.interested_batch_id == Batch.id)
        .where(Enquiry.institute_id == institute_id)
        .order_by(Enquiry.created_at.desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        EnquiryRow(
            id=enq.id,
            institute_id=enq.institute_id,
            student_name=enq.student_name,
            parent_phone=enq.parent_phone,
            class_level=enq.class_level or "",
            interested_batch_id=enq.interested_batch_id,
            interested_batch_name=batch_name or "",
            demo_date=enq.demo_date,
            follow_up_date=enq.follow_up_date,
            status=enq.status,
            notes=enq.notes,
            created_at=enq.created_at,
            updated_at=enq.updated_at,
        )
        for enq, batch_name in rows
    ]


async def create_enquiry(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_name: str,
    parent_phone: str,
    class_level: str = "",
    interested_batch_id: UUID | None,
    demo_date: date | None = None,
    follow_up_date: date | None,
    enquiry_status: str,
    notes: str,
    created_by_user_id: UUID | None,
) -> EnquiryRow:
    cleaned_name = format_proper_name(student_name)
    if len(cleaned_name) < 2:
        raise ValidationError("Student name must be at least 2 characters long")

    cleaned_phone = normalize_phone_e164(parent_phone) if parent_phone.strip() else ""
    batch_name = ""
    if interested_batch_id is not None:
        batch = (
            await session.execute(
                select(Batch).where(
                    Batch.id == interested_batch_id,
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if batch is None:
            raise NotFoundError("Interested batch not found in this institute")
        batch_name = batch.name

    now = datetime.now(UTC)
    enq = Enquiry(
        id=uuid4(),
        institute_id=institute_id,
        student_name=cleaned_name,
        parent_phone=cleaned_phone,
        class_level=class_level.strip()[:80],
        interested_batch_id=interested_batch_id,
        demo_date=demo_date,
        follow_up_date=follow_up_date,
        status=enquiry_status,
        notes=notes.strip()[:1000],
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(enq)
    await session.flush()

    return EnquiryRow(
        id=enq.id,
        institute_id=enq.institute_id,
        student_name=enq.student_name,
        parent_phone=enq.parent_phone,
        class_level=enq.class_level,
        interested_batch_id=enq.interested_batch_id,
        interested_batch_name=batch_name,
        demo_date=enq.demo_date,
        follow_up_date=enq.follow_up_date,
        status=enq.status,
        notes=enq.notes,
        created_at=enq.created_at,
        updated_at=enq.updated_at,
    )


async def update_enquiry(
    session: AsyncSession,
    *,
    institute_id: UUID,
    enquiry_id: UUID,
    student_name: str | None = None,
    parent_phone: str | None = None,
    class_level: str | None = None,
    interested_batch_id: UUID | None = None,
    clear_interested_batch: bool = False,
    demo_date: date | None = None,
    clear_demo_date: bool = False,
    follow_up_date: date | None = None,
    clear_follow_up_date: bool = False,
    enquiry_status: str | None = None,
    notes: str | None = None,
) -> EnquiryRow:
    stmt = select(Enquiry).where(
        Enquiry.id == enquiry_id,
        Enquiry.institute_id == institute_id,
    )
    enq = (await session.execute(stmt)).scalar_one_or_none()
    if enq is None:
        raise NotFoundError("Enquiry not found")

    if student_name is not None:
        cleaned = format_proper_name(student_name)
        if len(cleaned) < 2:
            raise ValidationError("Student name must be at least 2 characters long")
        enq.student_name = cleaned

    if parent_phone is not None:
        enq.parent_phone = normalize_phone_e164(parent_phone) if parent_phone.strip() else ""

    if class_level is not None:
        enq.class_level = class_level.strip()[:80]

    if clear_interested_batch:
        enq.interested_batch_id = None
    elif interested_batch_id is not None:
        batch = (
            await session.execute(
                select(Batch).where(
                    Batch.id == interested_batch_id,
                    Batch.institute_id == institute_id,
                    Batch.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if batch is None:
            raise NotFoundError("Interested batch not found in this institute")
        enq.interested_batch_id = interested_batch_id

    if clear_demo_date:
        enq.demo_date = None
    elif demo_date is not None:
        enq.demo_date = demo_date

    if clear_follow_up_date:
        enq.follow_up_date = None
    elif follow_up_date is not None:
        enq.follow_up_date = follow_up_date

    if enquiry_status is not None:
        enq.status = enquiry_status

    if notes is not None:
        enq.notes = notes.strip()[:1000]

    enq.updated_at = datetime.now(UTC)
    await session.flush()

    batch_name = ""
    if enq.interested_batch_id is not None:
        batch = (
            await session.execute(select(Batch.name).where(Batch.id == enq.interested_batch_id))
        ).scalar_one_or_none()
        batch_name = batch or ""

    return EnquiryRow(
        id=enq.id,
        institute_id=enq.institute_id,
        student_name=enq.student_name,
        parent_phone=enq.parent_phone,
        class_level=enq.class_level,
        interested_batch_id=enq.interested_batch_id,
        interested_batch_name=batch_name,
        demo_date=enq.demo_date,
        follow_up_date=enq.follow_up_date,
        status=enq.status,
        notes=enq.notes,
        created_at=enq.created_at,
        updated_at=enq.updated_at,
    )


async def delete_enquiry(
    session: AsyncSession,
    *,
    institute_id: UUID,
    enquiry_id: UUID,
) -> None:
    res = await session.execute(
        delete(Enquiry).where(
            Enquiry.id == enquiry_id,
            Enquiry.institute_id == institute_id,
        )
    )
    if res.rowcount == 0:
        raise NotFoundError("Enquiry not found")
