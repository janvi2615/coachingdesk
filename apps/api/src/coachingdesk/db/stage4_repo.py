"""Database operations for Stage 4: Institute UPI settings, student fees, and AI papers."""

from __future__ import annotations

import calendar
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.db.models import (
    AcademicSessionArchive,
    AiPracticePaper,
    AttendanceRecord,
    Batch,
    BatchEnrollment,
    Institute,
    InstituteFeeSetting,
    Notice,
    Student,
    StudentFee,
    Test,
    TestMark,
)
from coachingdesk.db.operations_repo import BatchRecord, ConflictError, NotFoundError


class ValidationError(Exception):
    """Raised when submitted payment proof data is invalid."""


@dataclass(frozen=True, slots=True)
class FeeSettingsRecord:
    institute_id: UUID
    upi_id: str
    upi_payee_name: str
    default_monthly_fee: float
    upi_qr_image_url: str = ""
    auto_generate_monthly_fees: bool = False
    fee_due_day: int = 10
    institute_address: str = ""


@dataclass(frozen=True, slots=True)
class MonthlyFeeGenerationResult:
    billing_month: str
    fee_label: str
    created_count: int
    skipped_existing_count: int
    skipped_no_fee_count: int
    fees: list[StudentFeeRecord] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class StudentFeeRecord:
    id: UUID
    institute_id: UUID
    student_id: UUID
    student_name: str
    roll_number: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    fee_label: str
    billing_month: str
    amount: float
    due_date: date
    status: str
    paid_at: datetime | None
    payment_mode: str
    receipt_number: str
    notes: str
    created_at: datetime
    paid_amount: float = 0.0
    discount_amount: float = 0.0
    remaining_due: float = 0.0
    utr_number: str = ""
    payment_proof_url: str = ""
    proof_submitted_at: datetime | None = None
    batch_names: list[str] = field(default_factory=list)
    is_previous_session_due: bool = False
    session_label: str = ""


@dataclass(frozen=True, slots=True)
class AiPracticePaperRecord:
    id: UUID
    institute_id: UUID
    batch_id: UUID
    title: str
    class_level: str
    subject: str
    topic: str
    question_type: str
    difficulty: str
    total_marks: int
    questions: list[dict[str, Any]]
    generator_source: str
    created_at: datetime
    paper_mode: str = "practice"
    answer_key_released: bool = False
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None


def _generate_receipt_number(now: datetime) -> str:
    return f"RCP-{now.strftime('%Y')}-{uuid4().hex[:6].upper()}"


async def get_fee_settings(
    session: AsyncSession,
    *,
    institute_id: UUID,
    fallback_institute_name: str = "",
) -> FeeSettingsRecord:
    """Fetch institute UPI, QR, address, and auto-monthly fee settings."""
    stmt = select(InstituteFeeSetting).where(InstituteFeeSetting.institute_id == institute_id)
    row = (await session.execute(stmt)).scalar_one_or_none()
    inst = (
        await session.execute(select(Institute).where(Institute.id == institute_id))
    ).scalar_one_or_none()
    inst_qr_url = inst.upi_qr_url if inst is not None else ""
    inst_name = inst.name if inst is not None and inst.name else fallback_institute_name
    inst_address = getattr(inst, "address", "") if inst is not None else ""

    if row is None:
        return FeeSettingsRecord(
            institute_id=institute_id,
            upi_id="",
            upi_payee_name=inst_name,
            default_monthly_fee=0.0,
            upi_qr_image_url=inst_qr_url,
            auto_generate_monthly_fees=False,
            fee_due_day=10,
            institute_address=inst_address,
        )
    return FeeSettingsRecord(
        institute_id=row.institute_id,
        upi_id=row.upi_id,
        upi_payee_name=row.upi_payee_name or inst_name,
        default_monthly_fee=float(row.default_monthly_fee),
        upi_qr_image_url=inst_qr_url or row.upi_qr_image_url,
        auto_generate_monthly_fees=bool(getattr(row, "auto_generate_monthly_fees", False)),
        fee_due_day=int(getattr(row, "fee_due_day", 10) or 10),
        institute_address=inst_address,
    )


async def upsert_fee_settings(
    session: AsyncSession,
    *,
    institute_id: UUID,
    upi_id: str,
    upi_payee_name: str,
    default_monthly_fee: float,
    upi_qr_image_url: str = "",
    auto_generate_monthly_fees: bool = False,
    fee_due_day: int = 10,
    institute_address: str | None = None,
) -> FeeSettingsRecord:
    """Save UPI ID, QR image URL, institute address, and auto-monthly fee configuration."""
    stmt = select(InstituteFeeSetting).where(InstituteFeeSetting.institute_id == institute_id)
    row = (await session.execute(stmt)).scalar_one_or_none()
    inst = (
        await session.execute(select(Institute).where(Institute.id == institute_id))
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    clean_upi = upi_id.strip()
    clean_name = upi_payee_name.strip()
    clean_qr_url = upi_qr_image_url.strip()
    clean_due_day = max(1, min(28, int(fee_due_day or 10)))
    fee_dec = Decimal(str(round(default_monthly_fee, 2)))

    if inst is not None:
        inst.upi_qr_url = clean_qr_url
        if institute_address is not None:
            inst.address = institute_address.strip()
        inst.updated_at = now

    resolved_address = (
        institute_address.strip()
        if institute_address is not None
        else (getattr(inst, "address", "") if inst is not None else "")
    )

    if row is None:
        row = InstituteFeeSetting(
            institute_id=institute_id,
            upi_id=clean_upi,
            upi_payee_name=clean_name,
            upi_qr_image_url=clean_qr_url,
            default_monthly_fee=fee_dec,
            auto_generate_monthly_fees=bool(auto_generate_monthly_fees),
            fee_due_day=clean_due_day,
            created_at=now,
            updated_at=now,
        )
        session.add(row)
    else:
        row.upi_id = clean_upi
        row.upi_payee_name = clean_name
        row.upi_qr_image_url = clean_qr_url
        row.default_monthly_fee = fee_dec
        row.auto_generate_monthly_fees = bool(auto_generate_monthly_fees)
        row.fee_due_day = clean_due_day
        row.updated_at = now
    await session.flush()
    return FeeSettingsRecord(
        institute_id=row.institute_id,
        upi_id=row.upi_id,
        upi_payee_name=row.upi_payee_name,
        default_monthly_fee=float(row.default_monthly_fee),
        upi_qr_image_url=row.upi_qr_image_url,
        auto_generate_monthly_fees=bool(row.auto_generate_monthly_fees),
        fee_due_day=int(row.fee_due_day),
        institute_address=resolved_address,
    )


async def _student_batch_names_map(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_ids: list[UUID],
) -> dict[UUID, list[str]]:
    if not student_ids:
        return {}
    stmt = (
        select(BatchEnrollment.student_id, Batch.name)
        .join(Batch, Batch.id == BatchEnrollment.batch_id)
        .where(
            BatchEnrollment.institute_id == institute_id,
            BatchEnrollment.student_id.in_(student_ids),
            Batch.is_active.is_(True),
        )
        .order_by(Batch.name.asc())
    )
    mapping: dict[UUID, list[str]] = {}
    for sid, bname in (await session.execute(stmt)).all():
        names = mapping.setdefault(sid, [])
        if bname not in names:
            names.append(bname)
    return mapping


def _to_fee_record(
    fee: StudentFee,
    student: Student,
    batch_names: list[str] | None = None,
) -> StudentFeeRecord:
    amt = float(fee.amount)
    disc = float(getattr(fee, "discount_amount", 0) or 0)
    paid_amt = float(getattr(fee, "paid_amount", 0) or 0)
    if fee.status == "paid" and paid_amt == 0 and amt > disc:
        paid_amt = round(max(0.0, amt - disc), 2)
    remaining = round(max(0.0, amt - disc - paid_amt), 2)
    return StudentFeeRecord(
        id=fee.id,
        institute_id=fee.institute_id,
        student_id=fee.student_id,
        student_name=student.full_name,
        roll_number=student.roll_number,
        phone_e164=student.phone_e164,
        parent_name=student.parent_name,
        parent_phone_e164=student.parent_phone_e164,
        fee_label=fee.fee_label,
        billing_month=fee.billing_month,
        amount=amt,
        paid_amount=paid_amt,
        discount_amount=disc,
        remaining_due=remaining,
        due_date=fee.due_date,
        status=fee.status,
        paid_at=fee.paid_at,
        payment_mode=fee.payment_mode,
        receipt_number=fee.receipt_number,
        notes=fee.notes,
        created_at=fee.created_at,
        utr_number=fee.utr_number or "",
        payment_proof_url=fee.payment_proof_url or "",
        proof_submitted_at=fee.proof_submitted_at,
        batch_names=list(batch_names or []),
        is_previous_session_due=bool(getattr(fee, "is_previous_session_due", False)),
        session_label=str(getattr(fee, "session_label", "") or ""),
    )


async def list_institute_fees(
    session: AsyncSession,
    *,
    institute_id: UUID,
) -> list[StudentFeeRecord]:
    """List all fee entries for an institute joined with student/parent/batch details."""
    stmt = (
        select(StudentFee, Student)
        .join(Student, Student.id == StudentFee.student_id)
        .where(StudentFee.institute_id == institute_id, Student.is_active.is_(True))
        .order_by(StudentFee.status.asc(), StudentFee.due_date.desc(), StudentFee.created_at.desc())
    )
    rows = (await session.execute(stmt)).all()
    batch_map = await _student_batch_names_map(
        session,
        institute_id=institute_id,
        student_ids=list({stu.id for _fee, stu in rows}),
    )
    return [_to_fee_record(fee, student, batch_map.get(student.id, [])) for fee, student in rows]


async def create_student_fee(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_id: UUID,
    created_by_user_id: UUID,
    fee_label: str,
    billing_month: str,
    amount: float,
    due_date: date,
    status: str = "pending",
    payment_mode: str = "",
    notes: str = "",
) -> StudentFeeRecord:
    """Create a fee entry for a single student in the institute."""
    stu_stmt = select(Student).where(
        Student.id == student_id,
        Student.institute_id == institute_id,
        Student.is_active.is_(True),
    )
    student = (await session.execute(stu_stmt)).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")

    now = datetime.now(UTC)
    is_paid = status == "paid"
    fee = StudentFee(
        id=uuid4(),
        institute_id=institute_id,
        student_id=student.id,
        fee_label=fee_label.strip(),
        billing_month=billing_month.strip(),
        amount=Decimal(str(round(amount, 2))),
        paid_amount=Decimal(str(round(amount, 2))) if is_paid else Decimal("0.00"),
        discount_amount=Decimal("0.00"),
        due_date=due_date,
        status="paid" if is_paid else "pending",
        paid_at=now if is_paid else None,
        payment_mode=(payment_mode or ("upi" if is_paid else "")).strip(),
        receipt_number=_generate_receipt_number(now) if is_paid else "",
        utr_number="",
        payment_proof_url="",
        proof_submitted_at=None,
        notes=notes.strip(),
        is_previous_session_due=False,
        session_label="",
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(fee)
    await session.flush()
    batch_map = await _student_batch_names_map(
        session,
        institute_id=institute_id,
        student_ids=[student.id],
    )
    return _to_fee_record(fee, student, batch_map.get(student.id, []))


async def create_bulk_batch_fees(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    created_by_user_id: UUID,
    fee_label: str,
    billing_month: str,
    amount: float,
    due_date: date,
    notes: str = "",
) -> list[StudentFeeRecord]:
    """Generate pending fee entries for enrolled students in a batch, skipping duplicates."""
    batch_stmt = select(Batch).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    batch = (await session.execute(batch_stmt)).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch not found")

    stu_stmt = (
        select(Student)
        .join(BatchEnrollment, BatchEnrollment.student_id == Student.id)
        .where(
            BatchEnrollment.batch_id == batch_id,
            Student.institute_id == institute_id,
            Student.is_active.is_(True),
        )
        .order_by(Student.full_name.asc())
    )
    students = (await session.execute(stu_stmt)).scalars().all()
    if not students:
        return []

    clean_label = " ".join(fee_label.split())
    existing_stmt = select(StudentFee.student_id).where(
        StudentFee.institute_id == institute_id,
        StudentFee.student_id.in_([stu.id for stu in students]),
        func.lower(func.btrim(StudentFee.fee_label)) == clean_label.lower(),
    )
    existing_student_ids = set((await session.execute(existing_stmt)).scalars().all())

    now = datetime.now(UTC)
    amount_dec = Decimal(str(round(amount, 2)))
    batch_map = await _student_batch_names_map(
        session,
        institute_id=institute_id,
        student_ids=[stu.id for stu in students],
    )
    created_rows: list[tuple[StudentFee, Student]] = []
    for stu in students:
        if stu.id in existing_student_ids:
            continue
        fee = StudentFee(
            id=uuid4(),
            institute_id=institute_id,
            student_id=stu.id,
            fee_label=clean_label,
            billing_month=billing_month.strip(),
            amount=amount_dec,
            paid_amount=Decimal("0.00"),
            discount_amount=Decimal("0.00"),
            due_date=due_date,
            status="pending",
            paid_at=None,
            payment_mode="",
            receipt_number="",
            utr_number="",
            payment_proof_url="",
            proof_submitted_at=None,
            notes=notes.strip(),
            is_previous_session_due=False,
            session_label="",
            created_by_user_id=created_by_user_id,
            created_at=now,
            updated_at=now,
        )
        session.add(fee)
        created_rows.append((fee, stu))
    await session.flush()
    return [
        _to_fee_record(fee, stu, batch_map.get(stu.id, [batch.name]))
        for fee, stu in created_rows
    ]


async def generate_current_month_fees(
    session: AsyncSession,
    *,
    institute_id: UUID,
    created_by_user_id: UUID,
    target_month: str | None = None,
) -> MonthlyFeeGenerationResult:
    """Auto-generate pending monthly fees for all active students (deduplicated per month)."""
    now = datetime.now(UTC)
    resolved_month = (target_month or now.strftime("%Y-%m")).strip()
    year_str, month_str = resolved_month.split("-", 1)
    year_num = int(year_str)
    month_num = int(month_str)

    setting = (
        await session.execute(
            select(InstituteFeeSetting).where(
                InstituteFeeSetting.institute_id == institute_id
            )
        )
    ).scalar_one_or_none()
    default_fee = float(setting.default_monthly_fee) if setting is not None else 0.0
    due_day = int(getattr(setting, "fee_due_day", 10) or 10) if setting is not None else 10
    last_day = calendar.monthrange(year_num, month_num)[1]
    resolved_due_date = date(year_num, month_num, max(1, min(due_day, last_day)))
    fee_label = f"{date(year_num, month_num, 1).strftime('%B %Y')} - Monthly Tuition Fee"

    students = (
        await session.execute(
            select(Student)
            .where(Student.institute_id == institute_id, Student.is_active.is_(True))
            .order_by(Student.full_name.asc())
        )
    ).scalars().all()
    if not students:
        return MonthlyFeeGenerationResult(
            billing_month=resolved_month,
            fee_label=fee_label,
            created_count=0,
            skipped_existing_count=0,
            skipped_no_fee_count=0,
            fees=[],
        )

    student_ids = [s.id for s in students]
    enroll_rows = (
        await session.execute(
            select(BatchEnrollment.student_id, Batch.name, Batch.monthly_fee)
            .join(Batch, Batch.id == BatchEnrollment.batch_id)
            .where(
                BatchEnrollment.institute_id == institute_id,
                BatchEnrollment.student_id.in_(student_ids),
                Batch.institute_id == institute_id,
                Batch.is_active.is_(True),
            )
            .order_by(Batch.name.asc())
        )
    ).all()

    batch_names_by_student: dict[UUID, list[str]] = {}
    batch_fee_by_student: dict[UUID, float] = {}
    for sid, bname, b_fee in enroll_rows:
        names = batch_names_by_student.setdefault(sid, [])
        if bname not in names:
            names.append(bname)
        if b_fee is not None and float(b_fee) > 0:
            batch_fee_by_student[sid] = max(batch_fee_by_student.get(sid, 0.0), float(b_fee))

    existing_rows = (
        await session.execute(
            select(StudentFee.student_id).where(
                StudentFee.institute_id == institute_id,
                StudentFee.student_id.in_(student_ids),
                or_(
                    StudentFee.billing_month == resolved_month,
                    func.lower(func.btrim(StudentFee.fee_label)) == fee_label.lower(),
                ),
            )
        )
    ).scalars().all()
    existing_set = set(existing_rows)

    created_fees: list[tuple[StudentFee, Student]] = []
    skipped_existing = 0
    skipped_no_fee = 0

    for stu in students:
        if stu.id in existing_set:
            skipped_existing += 1
            continue
        student_override_fee = getattr(stu, "monthly_fee", None)
        if student_override_fee is not None and float(student_override_fee) > 0:
            amount_val = float(student_override_fee)
        else:
            amount_val = batch_fee_by_student.get(stu.id, 0.0)
            if amount_val <= 0:
                amount_val = default_fee
        if amount_val <= 0:
            skipped_no_fee += 1
            continue

        fee = StudentFee(
            id=uuid4(),
            institute_id=institute_id,
            student_id=stu.id,
            fee_label=fee_label,
            billing_month=resolved_month,
            amount=Decimal(str(round(amount_val, 2))),
            paid_amount=Decimal("0.00"),
            discount_amount=Decimal("0.00"),
            due_date=resolved_due_date,
            status="pending",
            paid_at=None,
            payment_mode="",
            receipt_number="",
            utr_number="",
            payment_proof_url="",
            proof_submitted_at=None,
            notes="Auto-generated monthly fee",
            is_previous_session_due=False,
            session_label="",
            created_by_user_id=created_by_user_id,
            created_at=now,
            updated_at=now,
        )
        session.add(fee)
        created_fees.append((fee, stu))

    if created_fees:
        await session.flush()

    created_records = [
        _to_fee_record(fee, stu, batch_names_by_student.get(stu.id, []))
        for fee, stu in created_fees
    ]

    return MonthlyFeeGenerationResult(
        billing_month=resolved_month,
        fee_label=fee_label,
        created_count=len(created_records),
        skipped_existing_count=skipped_existing,
        skipped_no_fee_count=skipped_no_fee,
        fees=created_records,
    )


async def delete_student_fee(
    session: AsyncSession,
    *,
    institute_id: UUID,
    fee_id: UUID,
) -> None:
    """Delete a student fee entry owned by the institute."""
    res = await session.execute(
        delete(StudentFee).where(
            StudentFee.id == fee_id,
            StudentFee.institute_id == institute_id,
        )
    )
    if res.rowcount == 0:
        raise NotFoundError("Fee record not found")


async def update_fee_status(
    session: AsyncSession,
    *,
    institute_id: UUID,
    fee_id: UUID,
    status: str,
    payment_mode: str = "",
    paid_amount_now: float | None = None,
    discount_amount: float | None = None,
) -> StudentFeeRecord:
    """Update student fee payment status, partial payment, discount, receipt number and paid_at."""
    stmt = (
        select(StudentFee, Student)
        .join(Student, Student.id == StudentFee.student_id)
        .where(StudentFee.id == fee_id, StudentFee.institute_id == institute_id)
    )
    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise NotFoundError("Fee record not found")

    fee, student = row
    now = datetime.now(UTC)

    if status == "pending" and paid_amount_now is None and discount_amount is None:
        fee.status = "pending"
        fee.paid_amount = Decimal("0.00")
        fee.discount_amount = Decimal("0.00")
        fee.paid_at = None
        fee.payment_mode = ""
        fee.receipt_number = ""
        fee.utr_number = ""
        fee.payment_proof_url = ""
        fee.proof_submitted_at = None
    elif paid_amount_now is not None or discount_amount is not None:
        total_amount = float(fee.amount)
        current_disc = float(getattr(fee, "discount_amount", 0) or 0)
        resolved_disc = (
            round(max(0.0, min(total_amount, float(discount_amount))), 2)
            if discount_amount is not None
            else current_disc
        )
        net_payable = round(max(0.0, total_amount - resolved_disc), 2)
        current_paid = float(getattr(fee, "paid_amount", 0) or 0)
        added_payment = round(max(0.0, float(paid_amount_now or 0)), 2)
        new_paid = round(min(net_payable, current_paid + added_payment), 2)
        remaining = round(max(0.0, net_payable - new_paid), 2)

        fee.discount_amount = Decimal(str(resolved_disc))
        fee.paid_amount = Decimal(str(new_paid))

        if remaining <= 0.009:
            fee.status = "paid"
            fee.paid_at = now
            fee.payment_mode = (payment_mode or fee.payment_mode or "upi").strip()
            if not fee.receipt_number:
                fee.receipt_number = _generate_receipt_number(now)
        elif new_paid > 0:
            fee.status = "partial"
            fee.paid_at = now
            fee.payment_mode = (payment_mode or fee.payment_mode or "upi").strip()
            if not fee.receipt_number:
                fee.receipt_number = _generate_receipt_number(now)
        else:
            fee.status = "pending"
            fee.paid_at = None
            fee.payment_mode = ""
            fee.receipt_number = ""
    elif status == "paid":
        total_amount = float(fee.amount)
        current_disc = float(getattr(fee, "discount_amount", 0) or 0)
        net_payable = round(max(0.0, total_amount - current_disc), 2)
        fee.status = "paid"
        fee.paid_amount = Decimal(str(net_payable))
        fee.paid_at = fee.paid_at or now
        fee.payment_mode = (payment_mode or fee.payment_mode or "upi").strip()
        if not fee.receipt_number:
            fee.receipt_number = _generate_receipt_number(now)
    else:
        fee.status = "pending"
        fee.paid_amount = Decimal("0.00")
        fee.discount_amount = Decimal("0.00")
        fee.paid_at = None
        fee.payment_mode = ""
        fee.receipt_number = ""
        fee.utr_number = ""
        fee.payment_proof_url = ""
        fee.proof_submitted_at = None

    fee.updated_at = now
    await session.flush()
    batch_map = await _student_batch_names_map(
        session,
        institute_id=institute_id,
        student_ids=[student.id],
    )
    return _to_fee_record(fee, student, batch_map.get(student.id, []))


def _to_portal_fee_dict(
    *,
    fee: StudentFee,
    inst_name: str,
    setting: InstituteFeeSetting | None,
    inst_qr_url: str = "",
    inst_address: str = "",
    batch_names: list[str] | None = None,
) -> dict[str, Any]:
    resolved_qr = inst_qr_url or (setting.upi_qr_image_url if setting else "")
    amt = float(fee.amount)
    disc = float(getattr(fee, "discount_amount", 0) or 0)
    paid_amt = float(getattr(fee, "paid_amount", 0) or 0)
    if fee.status == "paid" and paid_amt == 0 and amt > disc:
        paid_amt = round(max(0.0, amt - disc), 2)
    remaining = round(max(0.0, amt - disc - paid_amt), 2)
    return {
        "id": str(fee.id),
        "institute_id": str(fee.institute_id),
        "institute_name": inst_name,
        "institute_address": inst_address,
        "upi_id": setting.upi_id if setting else "",
        "upi_payee_name": (setting.upi_payee_name if setting else "") or inst_name,
        "upi_qr_image_url": resolved_qr,
        "fee_label": fee.fee_label,
        "billing_month": fee.billing_month,
        "amount": amt,
        "paid_amount": paid_amt,
        "discount_amount": disc,
        "remaining_due": remaining,
        "due_date": fee.due_date.isoformat(),
        "status": fee.status,
        "paid_at": fee.paid_at.isoformat() if fee.paid_at else None,
        "payment_mode": fee.payment_mode,
        "receipt_number": fee.receipt_number,
        "utr_number": fee.utr_number,
        "payment_proof_url": fee.payment_proof_url,
        "proof_submitted_at": (
            fee.proof_submitted_at.isoformat() if fee.proof_submitted_at else None
        ),
        "batch_names": list(batch_names or []),
        "notes": fee.notes,
        "is_previous_session_due": bool(getattr(fee, "is_previous_session_due", False)),
        "session_label": str(getattr(fee, "session_label", "") or ""),
    }


async def get_public_fee_details(
    session: AsyncSession,
    *,
    fee_id: UUID,
) -> dict[str, Any]:
    """Fetch a single fee invoice and institute UPI settings for a shared payment link."""
    stmt = (
        select(StudentFee, Student, Institute)
        .join(Student, Student.id == StudentFee.student_id)
        .join(Institute, Institute.id == StudentFee.institute_id)
        .where(StudentFee.id == fee_id, Student.is_active.is_(True))
    )
    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise NotFoundError("This payment link is invalid or the fee record was not found.")

    fee, student, inst = row
    setting = (
        await session.execute(
            select(InstituteFeeSetting).where(
                InstituteFeeSetting.institute_id == fee.institute_id
            )
        )
    ).scalar_one_or_none()

    return {
        "student_name": student.full_name,
        "fee": _to_portal_fee_dict(
            fee=fee,
            inst_name=inst.name,
            setting=setting,
            inst_qr_url=inst.upi_qr_url,
        ),
    }


async def submit_fee_payment_proof(
    session: AsyncSession,
    *,
    fee_id: UUID,
    utr_number: str = "",
    payment_proof_url: str = "",
    user_id: UUID | None = None,
    phone_e164: str | None = None,
    institute_id: UUID | None = None,
    student_id: UUID | None = None,
    is_public_link: bool = False,
) -> dict[str, Any]:
    """Submit a student/parent UTR number or screenshot proof and mark verification_pending."""
    clean_utr = re.sub(r"\s+", "", utr_number.strip()).upper()
    clean_url = payment_proof_url.strip()

    if not clean_utr and not clean_url:
        raise ValidationError(
            "Please enter your 12-digit UTR / Transaction ID or upload a payment screenshot."
        )
    if clean_utr and not re.fullmatch(r"[A-Z0-9]{6,32}", clean_utr):
        raise ValidationError("UTR / Transaction ID must be between 6 and 32 letters or digits.")
    if clean_url and not clean_url.startswith(("https://", "http://")):
        raise ValidationError("Payment screenshot URL is invalid.")

    stmt = (
        select(StudentFee, Student, Institute)
        .join(Student, Student.id == StudentFee.student_id)
        .join(Institute, Institute.id == StudentFee.institute_id)
        .where(
            StudentFee.id == fee_id,
            Student.institute_id == StudentFee.institute_id,
            Student.is_active.is_(True),
        )
    )
    if not is_public_link:
        if institute_id is not None:
            stmt = stmt.where(
                StudentFee.institute_id == institute_id,
                Student.institute_id == institute_id,
            )
        owner_filters = []
        if student_id is not None:
            owner_filters.append(Student.id == student_id)
        if user_id is not None:
            owner_filters.append(Student.id == user_id)
            owner_filters.append(Student.user_id == user_id)
        if phone_e164:
            owner_filters.append(Student.phone_e164 == phone_e164)
        if not owner_filters:
            raise NotFoundError("Fee record not found.")
        stmt = stmt.where(or_(*owner_filters))

    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise NotFoundError("Fee record not found.")

    fee, _student, inst = row
    if fee.status == "paid":
        raise ConflictError("This fee has already been marked as PAID.")

    now = datetime.now(UTC)
    fee.status = "verification_pending"
    if clean_utr:
        fee.utr_number = clean_utr
    if clean_url:
        fee.payment_proof_url = clean_url
    fee.payment_mode = fee.payment_mode or "upi"
    fee.proof_submitted_at = now
    fee.updated_at = now
    await session.flush()

    setting = (
        await session.execute(
            select(InstituteFeeSetting).where(
                InstituteFeeSetting.institute_id == fee.institute_id
            )
        )
    ).scalar_one_or_none()
    return _to_portal_fee_dict(
        fee=fee,
        inst_name=inst.name,
        setting=setting,
        inst_qr_url=inst.upi_qr_url,
    )


def _to_paper_record(row: AiPracticePaper) -> AiPracticePaperRecord:
    return AiPracticePaperRecord(
        id=row.id,
        institute_id=row.institute_id,
        batch_id=row.batch_id,
        title=row.title,
        class_level=row.class_level,
        subject=row.subject,
        topic=row.topic,
        question_type=row.question_type,
        difficulty=row.difficulty,
        total_marks=row.total_marks,
        questions=list(row.questions_json or []),
        generator_source=row.generator_source,
        created_at=row.created_at,
        paper_mode=getattr(row, "paper_mode", "practice") or "practice",
        answer_key_released=bool(getattr(row, "answer_key_released", False)),
        scheduled_start_at=getattr(row, "scheduled_start_at", None),
        scheduled_end_at=getattr(row, "scheduled_end_at", None),
    )


async def list_batch_ai_papers(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    teacher_user_id: UUID | None = None,
) -> list[AiPracticePaperRecord]:
    """List published AI practice papers for a batch."""
    batch_stmt = select(Batch.id).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    if teacher_user_id is not None:
        batch_stmt = batch_stmt.where(Batch.teacher_user_id == teacher_user_id)
    if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
        raise NotFoundError("Batch not found")

    stmt = (
        select(AiPracticePaper)
        .where(AiPracticePaper.institute_id == institute_id, AiPracticePaper.batch_id == batch_id)
        .order_by(AiPracticePaper.created_at.desc())
    )
    rows = (await session.execute(stmt)).scalars().all()
    return [_to_paper_record(r) for r in rows]


async def create_batch_ai_paper(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    created_by_user_id: UUID,
    title: str,
    class_level: str,
    subject: str,
    topic: str,
    question_type: str,
    difficulty: str,
    total_marks: int,
    questions: list[dict[str, Any]],
    generator_source: str,
    paper_mode: str = "practice",
    scheduled_start_at: datetime | None = None,
    scheduled_end_at: datetime | None = None,
    teacher_user_id: UUID | None = None,
) -> AiPracticePaperRecord:
    """Publish a generated AI practice paper to a batch."""
    batch_stmt = select(Batch.id).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    if teacher_user_id is not None:
        batch_stmt = batch_stmt.where(Batch.teacher_user_id == teacher_user_id)
    if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
        raise NotFoundError("Batch not found")

    now = datetime.now(UTC)
    row = AiPracticePaper(
        id=uuid4(),
        institute_id=institute_id,
        batch_id=batch_id,
        title=title.strip(),
        class_level=class_level.strip(),
        subject=subject.strip(),
        topic=topic.strip(),
        question_type=question_type,
        difficulty=difficulty,
        total_marks=total_marks,
        questions_json=questions,
        generator_source=generator_source,
        paper_mode=paper_mode,
        answer_key_released=False,
        scheduled_start_at=scheduled_start_at,
        scheduled_end_at=scheduled_end_at,
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    return _to_paper_record(row)


async def set_ai_paper_answer_key_released(
    session: AsyncSession,
    *,
    institute_id: UUID,
    paper_id: UUID,
    released: bool = True,
    teacher_user_id: UUID | None = None,
) -> AiPracticePaperRecord:
    """Release or hide the answer key for an exam-mode AI practice paper."""
    paper = (
        await session.execute(
            select(AiPracticePaper).where(
                AiPracticePaper.id == paper_id,
                AiPracticePaper.institute_id == institute_id,
            )
        )
    ).scalar_one_or_none()
    if paper is None:
        raise NotFoundError("Practice paper not found")

    if teacher_user_id is not None:
        batch_stmt = select(Batch.id).where(
            Batch.id == paper.batch_id,
            Batch.institute_id == institute_id,
            Batch.is_active.is_(True),
            Batch.teacher_user_id == teacher_user_id,
        )
        if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
            raise NotFoundError("Batch not found")

    paper.answer_key_released = bool(released)
    paper.updated_at = datetime.now(UTC)
    await session.flush()
    return _to_paper_record(paper)


async def update_ai_paper_schedule(
    session: AsyncSession,
    *,
    institute_id: UUID,
    paper_id: UUID,
    paper_mode: str | None = None,
    scheduled_start_at: datetime | None = None,
    scheduled_end_at: datetime | None = None,
    teacher_user_id: UUID | None = None,
) -> AiPracticePaperRecord:
    """Update mode and schedule window for an already-published AI practice paper."""
    paper = (
        await session.execute(
            select(AiPracticePaper).where(
                AiPracticePaper.id == paper_id,
                AiPracticePaper.institute_id == institute_id,
            )
        )
    ).scalar_one_or_none()
    if paper is None:
        raise NotFoundError("Practice paper not found")

    if teacher_user_id is not None:
        batch_stmt = select(Batch.id).where(
            Batch.id == paper.batch_id,
            Batch.institute_id == institute_id,
            Batch.is_active.is_(True),
            Batch.teacher_user_id == teacher_user_id,
        )
        if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
            raise NotFoundError("Batch not found")

    if paper_mode is not None:
        paper.paper_mode = paper_mode
    paper.scheduled_start_at = scheduled_start_at
    paper.scheduled_end_at = scheduled_end_at
    paper.updated_at = datetime.now(UTC)
    await session.flush()
    return _to_paper_record(paper)


async def delete_ai_paper(
    session: AsyncSession,
    *,
    institute_id: UUID,
    paper_id: UUID,
    teacher_user_id: UUID | None = None,
) -> None:
    """Delete a published AI practice paper owned by the institute (and assigned teacher if restricted)."""
    if teacher_user_id is not None:
        existing = (
            await session.execute(
                select(AiPracticePaper).where(
                    AiPracticePaper.id == paper_id,
                    AiPracticePaper.institute_id == institute_id,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            raise NotFoundError("Practice paper not found")
        batch_stmt = select(Batch.id).where(
            Batch.id == existing.batch_id,
            Batch.institute_id == institute_id,
            Batch.is_active.is_(True),
            Batch.teacher_user_id == teacher_user_id,
        )
        if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
            raise NotFoundError("Batch not found")
    stmt = delete(AiPracticePaper).where(
        AiPracticePaper.id == paper_id,
        AiPracticePaper.institute_id == institute_id,
    )
    res = await session.execute(stmt)
    if res.rowcount == 0:
        raise NotFoundError("Practice paper not found")


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _strip_question_answer_key(question: dict[str, Any]) -> dict[str, Any]:
    """Return a copy of a question dict with all answer-key fields stripped."""
    return {
        **question,
        "correct_option_index": None,
        "answer_key": "",
        "explanation": "",
    }


def serialize_student_practice_paper(
    paper: AiPracticePaper | AiPracticePaperRecord,
    *,
    batch_name: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Serialize an AI paper for the student portal, enforcing exam mode & time-lock."""
    current_now = _ensure_utc(now) or datetime.now(UTC)
    raw_questions = list(
        getattr(paper, "questions_json", None)
        if hasattr(paper, "questions_json")
        else getattr(paper, "questions", []) or []
    )
    paper_mode = getattr(paper, "paper_mode", "practice") or "practice"
    answer_key_released = bool(getattr(paper, "answer_key_released", False))
    answer_key_visible = (paper_mode == "practice") or answer_key_released

    start_at = _ensure_utc(getattr(paper, "scheduled_start_at", None))
    end_at = _ensure_utc(getattr(paper, "scheduled_end_at", None))

    is_before_start = start_at is not None and current_now < start_at
    is_after_end = end_at is not None and current_now > end_at
    is_locked = is_before_start or (is_after_end and not answer_key_visible)
    lock_reason: str | None = None
    if is_before_start:
        lock_reason = "not_started"
    elif is_locked:
        lock_reason = "ended"

    if is_before_start:
        paper_status = "upcoming"
    elif is_after_end:
        paper_status = "closed"
    else:
        paper_status = "open"

    if is_locked:
        questions_out: list[dict[str, Any]] = []
    elif answer_key_visible:
        questions_out = raw_questions
    else:
        questions_out = [_strip_question_answer_key(q) for q in raw_questions]

    return {
        "id": str(paper.id),
        "batch_id": str(paper.batch_id),
        "batch_name": batch_name,
        "title": paper.title,
        "class_level": paper.class_level,
        "subject": paper.subject,
        "topic": paper.topic,
        "question_type": paper.question_type,
        "difficulty": paper.difficulty,
        "total_marks": paper.total_marks,
        "questions": questions_out,
        "question_count": len(raw_questions),
        "generator_source": paper.generator_source,
        "paper_mode": paper_mode,
        "answer_key_released": answer_key_released,
        "answer_key_visible": answer_key_visible,
        "scheduled_start_at": start_at.isoformat() if start_at else None,
        "scheduled_end_at": end_at.isoformat() if end_at else None,
        "status": paper_status,
        "is_locked": is_locked,
        "lock_reason": lock_reason,
        "server_now": current_now.isoformat(),
        "created_at": paper.created_at.isoformat(),
    }


async def get_student_stage4_portal_data(
    session: AsyncSession,
    *,
    student_ids: list[UUID],
    institute_ids: list[UUID],
    batch_ids: list[UUID],
    batch_name_map: dict[UUID, str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Fetch student fees (with institute UPI details) and batch AI practice papers."""
    if not student_ids:
        return [], []

    inst_map: dict[UUID, Institute] = {}
    if institute_ids:
        inst_rows = (
            await session.execute(select(Institute).where(Institute.id.in_(institute_ids)))
        ).scalars().all()
        inst_map = {i.id: i for i in inst_rows}

    settings_map: dict[UUID, InstituteFeeSetting] = {}
    if institute_ids:
        set_rows = (
            await session.execute(
                select(InstituteFeeSetting).where(
                    InstituteFeeSetting.institute_id.in_(institute_ids)
                )
            )
        ).scalars().all()
        settings_map = {s.institute_id: s for s in set_rows}

    fee_stmt = (
        select(StudentFee)
        .where(
            StudentFee.student_id.in_(student_ids),
            StudentFee.institute_id.in_(institute_ids),
        )
        .order_by(StudentFee.status.asc(), StudentFee.due_date.desc())
    )
    fee_rows = (await session.execute(fee_stmt)).scalars().all()
    fees_out: list[dict[str, Any]] = []
    batch_names_list = list(dict.fromkeys(batch_name_map.values()))
    for fee in fee_rows:
        inst_obj = inst_map.get(fee.institute_id)
        inst_name = inst_obj.name if inst_obj else "Coaching Institute"
        inst_qr_url = inst_obj.upi_qr_url if inst_obj else ""
        inst_address = getattr(inst_obj, "address", "") if inst_obj else ""
        setting = settings_map.get(fee.institute_id)
        fees_out.append(
            _to_portal_fee_dict(
                fee=fee,
                inst_name=inst_name,
                setting=setting,
                inst_qr_url=inst_qr_url,
                inst_address=inst_address,
                batch_names=batch_names_list,
            )
        )

    papers_out: list[dict[str, Any]] = []
    if institute_ids:
        paper_batch_filter = (
            or_(AiPracticePaper.batch_id.in_(batch_ids), AiPracticePaper.batch_id.is_(None))
            if batch_ids
            else AiPracticePaper.batch_id.is_(None)
        )
        paper_stmt = (
            select(AiPracticePaper)
            .where(
                AiPracticePaper.institute_id.in_(institute_ids),
                paper_batch_filter,
            )
            .order_by(AiPracticePaper.created_at.desc())
        )
        now_utc = datetime.now(UTC)
        for paper in (await session.execute(paper_stmt)).scalars().all():
            papers_out.append(
                serialize_student_practice_paper(
                    paper,
                    batch_name=batch_name_map.get(paper.batch_id, ""),
                    now=now_utc,
                )
            )

    return fees_out, papers_out


@dataclass(frozen=True, slots=True)
class BatchPromotionResult:
    batch: BatchRecord
    promoted_student_count: int
    archived_session_id: UUID | None
    session_label: str
    carried_dues_count: int
    carried_dues_total: float


@dataclass(frozen=True, slots=True)
class AcademicHistoryRecord:
    id: UUID
    institute_id: UUID
    batch_id: UUID | None
    session_label: str
    old_batch_name: str
    new_batch_name: str
    archived_at: datetime
    summary: dict[str, Any]


async def promote_batch_and_archive_session(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
    promoted_by_user_id: UUID,
    new_name: str,
    new_monthly_fee: float | None = None,
    update_monthly_fee: bool = False,
    teacher_user_id: UUID | None = None,
    teacher_name: str | None = None,
    update_teacher: bool = False,
    schedule_text: str | None = None,
    student_ids: list[UUID] | None = None,
    session_label: str = "",
    archive_prior_session: bool = True,
) -> BatchPromotionResult:
    """Promote a batch in 1 click, archive prior session history, reset attendance, and carry unpaid dues."""
    batch = (
        await session.execute(
            select(Batch).where(
                Batch.id == batch_id,
                Batch.institute_id == institute_id,
                Batch.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch not found")

    old_batch_name = batch.name
    now = datetime.now(UTC)
    resolved_session_label = session_label.strip() or f"{now.year - 1}-{str(now.year)[-2:]}"

    enrolled_students = (
        await session.execute(
            select(Student)
            .join(BatchEnrollment, BatchEnrollment.student_id == Student.id)
            .where(
                BatchEnrollment.institute_id == institute_id,
                BatchEnrollment.batch_id == batch.id,
                Student.institute_id == institute_id,
                Student.is_active.is_(True),
            )
            .order_by(Student.full_name.asc())
        )
    ).scalars().all()

    if student_ids is not None:
        selected_set = set(student_ids)
        target_students = [s for s in enrolled_students if s.id in selected_set]
    else:
        target_students = list(enrolled_students)

    target_ids = [s.id for s in target_students]
    student_lookup = {s.id: s for s in target_students}

    archived_session_id: UUID | None = None
    carried_dues_count = 0
    carried_dues_total = 0.0

    if archive_prior_session:
        # 1. Snapshot attendance per student in this batch
        attendance_archive: list[dict[str, Any]] = []
        if target_ids:
            att_rows = (
                await session.execute(
                    select(AttendanceRecord.student_id, AttendanceRecord.status).where(
                        AttendanceRecord.institute_id == institute_id,
                        AttendanceRecord.batch_id == batch.id,
                        AttendanceRecord.student_id.in_(target_ids),
                    )
                )
            ).all()
            att_counts: dict[UUID, dict[str, int]] = {}
            for sid, st in att_rows:
                bucket = att_counts.setdefault(
                    sid, {"present": 0, "absent": 0, "late": 0, "total": 0}
                )
                bucket["total"] += 1
                if st in ("present", "absent", "late"):
                    bucket[st] += 1

            for stu in target_students:
                c = att_counts.get(stu.id, {"present": 0, "absent": 0, "late": 0, "total": 0})
                attended = c["present"] + c["late"]
                pct = round((attended / c["total"]) * 100) if c["total"] > 0 else 0
                attendance_archive.append(
                    {
                        "student_id": str(stu.id),
                        "student_name": stu.full_name,
                        "roll_number": stu.roll_number,
                        "present": c["present"],
                        "absent": c["absent"],
                        "late": c["late"],
                        "total": c["total"],
                        "percentage": pct,
                    }
                )

        # 2. Snapshot tests & marks for this batch
        tests_archive: list[dict[str, Any]] = []
        batch_tests = (
            await session.execute(
                select(Test)
                .where(Test.institute_id == institute_id, Test.batch_id == batch.id)
                .order_by(Test.test_date.desc())
            )
        ).scalars().all()
        batch_test_ids = [t.id for t in batch_tests]
        if batch_test_ids and target_ids:
            mark_rows = (
                await session.execute(
                    select(TestMark).where(
                        TestMark.institute_id == institute_id,
                        TestMark.test_id.in_(batch_test_ids),
                        TestMark.student_id.in_(target_ids),
                    )
                )
            ).scalars().all()
            marks_by_test: dict[UUID, list[dict[str, Any]]] = {}
            test_max_map = {t.id: float(t.max_marks) for t in batch_tests}
            for m in mark_rows:
                stu_obj = student_lookup.get(m.student_id)
                max_m = test_max_map.get(m.test_id, 100.0)
                obtained = float(m.marks_obtained)
                pct = round((obtained / max_m) * 100) if max_m > 0 else 0
                marks_by_test.setdefault(m.test_id, []).append(
                    {
                        "student_id": str(m.student_id),
                        "student_name": stu_obj.full_name if stu_obj else "Student",
                        "roll_number": stu_obj.roll_number if stu_obj else "",
                        "marks_obtained": obtained,
                        "max_marks": max_m,
                        "percentage": pct,
                        "remarks": m.remarks,
                    }
                )
            for t in batch_tests:
                t_marks = marks_by_test.get(t.id, [])
                if t_marks:
                    tests_archive.append(
                        {
                            "test_id": str(t.id),
                            "title": t.title,
                            "subject": getattr(t, "subject", "") or "",
                            "test_date": t.test_date.isoformat(),
                            "max_marks": float(t.max_marks),
                            "marks": t_marks,
                        }
                    )

        # 3. Snapshot paid fee receipts & carry forward unpaid dues
        receipts_archive: list[dict[str, Any]] = []
        if target_ids:
            fee_rows = (
                await session.execute(
                    select(StudentFee).where(
                        StudentFee.institute_id == institute_id,
                        StudentFee.student_id.in_(target_ids),
                    )
                )
            ).scalars().all()
            for fee in fee_rows:
                stu_obj = student_lookup.get(fee.student_id)
                if fee.status == "paid":
                    receipts_archive.append(
                        {
                            "fee_id": str(fee.id),
                            "student_id": str(fee.student_id),
                            "student_name": stu_obj.full_name if stu_obj else "Student",
                            "fee_label": fee.fee_label,
                            "billing_month": fee.billing_month,
                            "amount": float(fee.amount),
                            "paid_at": fee.paid_at.isoformat() if fee.paid_at else None,
                            "payment_mode": fee.payment_mode,
                            "receipt_number": fee.receipt_number,
                        }
                    )
                else:
                    fee.is_previous_session_due = True
                    fee.session_label = resolved_session_label
                    fee.updated_at = now
                    carried_dues_count += 1
                    carried_dues_total = round(carried_dues_total + float(fee.amount), 2)

        # 4. Snapshot notices for this batch or institute-wide
        notices_archive: list[dict[str, Any]] = []
        notice_rows = (
            await session.execute(
                select(Notice)
                .where(
                    Notice.institute_id == institute_id,
                    Notice.is_active.is_(True),
                    or_(Notice.batch_id == batch.id, Notice.batch_id.is_(None)),
                )
                .order_by(Notice.created_at.desc())
            )
        ).scalars().all()
        for n in notice_rows:
            notices_archive.append(
                {
                    "notice_id": str(n.id),
                    "title": n.title,
                    "message": n.message,
                    "priority": n.priority,
                    "batch_id": str(n.batch_id) if n.batch_id else None,
                    "created_at": n.created_at.isoformat(),
                }
            )

        archive_id = uuid4()
        archive_row = AcademicSessionArchive(
            id=archive_id,
            institute_id=institute_id,
            batch_id=batch.id,
            session_label=resolved_session_label,
            old_batch_name=old_batch_name,
            new_batch_name=new_name.strip(),
            archived_by_user_id=promoted_by_user_id,
            archived_at=now,
            summary_json={
                "student_ids": [str(sid) for sid in target_ids],
                "promoted_student_count": len(target_ids),
                "carried_dues_count": carried_dues_count,
                "carried_dues_total": carried_dues_total,
                "attendance": attendance_archive,
                "tests": tests_archive,
                "fee_receipts": receipts_archive,
                "notices": notices_archive,
            },
        )
        session.add(archive_row)
        archived_session_id = archive_id

        # 5. Reset attendance & marks for the promoted students so new session starts at 0%
        if target_ids:
            await session.execute(
                delete(AttendanceRecord).where(
                    AttendanceRecord.institute_id == institute_id,
                    AttendanceRecord.batch_id == batch.id,
                    AttendanceRecord.student_id.in_(target_ids),
                )
            )
            if batch_test_ids:
                await session.execute(
                    delete(TestMark).where(
                        TestMark.institute_id == institute_id,
                        TestMark.test_id.in_(batch_test_ids),
                        TestMark.student_id.in_(target_ids),
                    )
                )
                if len(target_ids) == len(enrolled_students):
                    await session.execute(
                        delete(Test).where(
                            Test.institute_id == institute_id,
                            Test.id.in_(batch_test_ids),
                        )
                    )

    # 6. Update batch details and promoted students
    batch.name = new_name.strip()
    if update_monthly_fee:
        batch.monthly_fee = (
            Decimal(str(round(new_monthly_fee, 2)))
            if new_monthly_fee is not None
            else None
        )
    if update_teacher:
        batch.teacher_user_id = teacher_user_id
        batch.teacher_name = (teacher_name or "").strip()
    if schedule_text is not None:
        batch.schedule_text = schedule_text.strip()
    batch.updated_at = now

    for stu in target_students:
        stu.course = new_name.strip()
        if update_monthly_fee and new_monthly_fee is not None:
            stu.monthly_fee = Decimal(str(round(new_monthly_fee, 2)))
        stu.updated_at = now

    await session.flush()

    return BatchPromotionResult(
        batch=BatchRecord(
            id=batch.id,
            institute_id=batch.institute_id,
            name=batch.name,
            subject=batch.subject,
            schedule_text=batch.schedule_text,
            teacher_user_id=batch.teacher_user_id,
            teacher_name=batch.teacher_name,
            student_count=len(enrolled_students),
            monthly_fee=float(batch.monthly_fee) if batch.monthly_fee is not None else None,
        ),
        promoted_student_count=len(target_students),
        archived_session_id=archived_session_id,
        session_label=resolved_session_label,
        carried_dues_count=carried_dues_count,
        carried_dues_total=carried_dues_total,
    )


async def list_academic_history(
    session: AsyncSession,
    *,
    institute_id: UUID,
    student_id: UUID | None = None,
) -> list[AcademicHistoryRecord]:
    """List archived academic sessions for an institute (optionally filtered to one student)."""
    rows = (
        await session.execute(
            select(AcademicSessionArchive)
            .where(AcademicSessionArchive.institute_id == institute_id)
            .order_by(AcademicSessionArchive.archived_at.desc())
        )
    ).scalars().all()

    results: list[AcademicHistoryRecord] = []
    target_sid = str(student_id) if student_id is not None else None

    for row in rows:
        raw_summary = dict(row.summary_json or {})
        if target_sid is not None:
            stu_ids = [str(x) for x in raw_summary.get("student_ids", [])]
            if target_sid not in stu_ids:
                continue
            filtered_att = [
                a for a in raw_summary.get("attendance", []) if a.get("student_id") == target_sid
            ]
            filtered_tests = []
            for t in raw_summary.get("tests", []):
                t_marks = [m for m in t.get("marks", []) if m.get("student_id") == target_sid]
                if t_marks:
                    filtered_tests.append({**t, "marks": t_marks})
            filtered_receipts = [
                r for r in raw_summary.get("fee_receipts", []) if r.get("student_id") == target_sid
            ]
            summary_out = {
                **raw_summary,
                "attendance": filtered_att,
                "tests": filtered_tests,
                "fee_receipts": filtered_receipts,
            }
        else:
            summary_out = raw_summary

        results.append(
            AcademicHistoryRecord(
                id=row.id,
                institute_id=row.institute_id,
                batch_id=row.batch_id,
                session_label=row.session_label,
                old_batch_name=row.old_batch_name,
                new_batch_name=row.new_batch_name,
                archived_at=row.archived_at,
                summary=summary_out,
            )
        )
    return results
