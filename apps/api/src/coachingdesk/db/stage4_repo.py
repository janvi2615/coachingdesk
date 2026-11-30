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
    AiPracticePaper,
    Batch,
    BatchEnrollment,
    Institute,
    InstituteFeeSetting,
    Student,
    StudentFee,
)
from coachingdesk.db.operations_repo import ConflictError, NotFoundError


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
    utr_number: str = ""
    payment_proof_url: str = ""
    proof_submitted_at: datetime | None = None
    batch_names: list[str] = field(default_factory=list)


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
        amount=float(fee.amount),
        due_date=fee.due_date,
        status=fee.status,
        paid_at=fee.paid_at,
        payment_mode=fee.payment_mode,
        receipt_number=fee.receipt_number,
        notes=fee.notes,
        created_at=fee.created_at,
        utr_number=fee.utr_number,
        payment_proof_url=fee.payment_proof_url,
        proof_submitted_at=fee.proof_submitted_at,
        batch_names=list(batch_names or []),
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
        raise NotFoundError("Student nahi mila")

    now = datetime.now(UTC)
    is_paid = status == "paid"
    fee = StudentFee(
        id=uuid4(),
        institute_id=institute_id,
        student_id=student.id,
        fee_label=fee_label.strip(),
        billing_month=billing_month.strip(),
        amount=Decimal(str(round(amount, 2))),
        due_date=due_date,
        status="paid" if is_paid else "pending",
        paid_at=now if is_paid else None,
        payment_mode=(payment_mode or ("upi" if is_paid else "")).strip(),
        receipt_number=_generate_receipt_number(now) if is_paid else "",
        notes=notes.strip(),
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
        raise NotFoundError("Batch nahi mila")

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
    created: list[StudentFeeRecord] = []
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
            due_date=due_date,
            status="pending",
            paid_at=None,
            payment_mode="",
            receipt_number="",
            notes=notes.strip(),
            created_by_user_id=created_by_user_id,
            created_at=now,
            updated_at=now,
        )
        session.add(fee)
        created.append(_to_fee_record(fee, stu, batch_map.get(stu.id, [batch.name])))
    await session.flush()
    return created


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

    created_records: list[StudentFeeRecord] = []
    skipped_existing = 0
    skipped_no_fee = 0

    for stu in students:
        if stu.id in existing_set:
            skipped_existing += 1
            continue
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
            due_date=resolved_due_date,
            status="pending",
            paid_at=None,
            payment_mode="",
            receipt_number="",
            notes="Auto-generated monthly fee",
            created_by_user_id=created_by_user_id,
            created_at=now,
            updated_at=now,
        )
        session.add(fee)
        created_records.append(
            _to_fee_record(fee, stu, batch_names_by_student.get(stu.id, []))
        )

    if created_records:
        await session.flush()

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
        raise NotFoundError("Fee record nahi mila")


async def update_fee_status(
    session: AsyncSession,
    *,
    institute_id: UUID,
    fee_id: UUID,
    status: str,
    payment_mode: str = "",
) -> StudentFeeRecord:
    """Toggle a student fee between pending and paid, managing receipt number and paid_at."""
    stmt = (
        select(StudentFee, Student)
        .join(Student, Student.id == StudentFee.student_id)
        .where(StudentFee.id == fee_id, StudentFee.institute_id == institute_id)
    )
    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise NotFoundError("Fee record nahi mila")

    fee, student = row
    now = datetime.now(UTC)
    if status == "paid":
        fee.status = "paid"
        fee.paid_at = fee.paid_at or now
        fee.payment_mode = (payment_mode or fee.payment_mode or "upi").strip()
        if not fee.receipt_number:
            fee.receipt_number = _generate_receipt_number(now)
    else:
        fee.status = "pending"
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
        "amount": float(fee.amount),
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
        raise NotFoundError("Payment link valid nahi hai ya fee record nahi mila.")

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
        raise ValidationError("Kripya 12-digit UTR / Transaction ID ya payment screenshot dein.")
    if clean_utr and not re.fullmatch(r"[A-Z0-9]{6,32}", clean_utr):
        raise ValidationError("UTR / Transaction ID 6 se 32 letters/digits ka hona chahiye.")
    if clean_url and not clean_url.startswith(("https://", "http://")):
        raise ValidationError("Payment screenshot URL valid nahi hai.")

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
            raise NotFoundError("Fee record nahi mila.")
        stmt = stmt.where(or_(*owner_filters))

    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise NotFoundError("Fee record nahi mila.")

    fee, _student, inst = row
    if fee.status == "paid":
        raise ConflictError("Yeh fee pehle hi PAID verify ho chuki hai.")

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
    )


async def list_batch_ai_papers(
    session: AsyncSession,
    *,
    institute_id: UUID,
    batch_id: UUID,
) -> list[AiPracticePaperRecord]:
    """List published AI practice papers for a batch."""
    batch_stmt = select(Batch.id).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
        raise NotFoundError("Batch nahi mila")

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
) -> AiPracticePaperRecord:
    """Publish a generated AI practice paper to a batch."""
    batch_stmt = select(Batch.id).where(
        Batch.id == batch_id,
        Batch.institute_id == institute_id,
        Batch.is_active.is_(True),
    )
    if (await session.execute(batch_stmt)).scalar_one_or_none() is None:
        raise NotFoundError("Batch nahi mila")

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
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    return _to_paper_record(row)


async def delete_ai_paper(
    session: AsyncSession,
    *,
    institute_id: UUID,
    paper_id: UUID,
) -> None:
    """Delete a published AI practice paper owned by the institute."""
    stmt = delete(AiPracticePaper).where(
        AiPracticePaper.id == paper_id,
        AiPracticePaper.institute_id == institute_id,
    )
    res = await session.execute(stmt)
    if res.rowcount == 0:
        raise NotFoundError("Practice paper nahi mila")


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
        for paper in (await session.execute(paper_stmt)).scalars().all():
            papers_out.append(
                {
                    "id": str(paper.id),
                    "batch_id": str(paper.batch_id),
                    "batch_name": batch_name_map.get(paper.batch_id, ""),
                    "title": paper.title,
                    "class_level": paper.class_level,
                    "subject": paper.subject,
                    "topic": paper.topic,
                    "question_type": paper.question_type,
                    "difficulty": paper.difficulty,
                    "total_marks": paper.total_marks,
                    "questions": list(paper.questions_json or []),
                    "generator_source": paper.generator_source,
                    "created_at": paper.created_at.isoformat(),
                }
            )

    return fees_out, papers_out
