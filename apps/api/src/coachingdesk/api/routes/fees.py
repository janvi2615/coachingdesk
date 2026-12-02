"""Institute UPI settings and student fees endpoints."""

import inspect
import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.api.routes.student_portal import (
    StudentPortalFeeItem,
    SubmitPaymentProofRequest,
    SubmitPaymentProofResponse,
)
from coachingdesk.db.models import Student, StudentFee
from coachingdesk.db.operations_repo import ConflictError, NotFoundError
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.stage4_repo import ValidationError as ProofValidationError
from coachingdesk.db.stage4_repo import (
    create_bulk_batch_fees,
    create_student_fee,
    delete_student_fee,
    generate_current_month_fees,
    get_fee_settings,
    get_public_fee_details,
    list_institute_fees,
    submit_fee_payment_proof,
    update_fee_status,
    upsert_fee_settings,
)
from coachingdesk.services.push_notifications import schedule_push_to_role, schedule_push_to_user

router = APIRouter(prefix="/v1/fees", tags=["fees"])
public_fees_router = APIRouter(prefix="/v1/public/fees", tags=["public-fees"])

FeeStatus = Literal["pending", "partial", "verification_pending", "paid"]
PaymentMode = Literal["", "upi", "cash", "bank"]
_UPI_RE = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$")


class FeeSettingsItem(BaseModel):
    institute_id: UUID
    upi_id: str
    upi_payee_name: str
    default_monthly_fee: float
    upi_qr_image_url: str = ""
    auto_generate_monthly_fees: bool = False
    fee_due_day: int = 10
    institute_address: str = ""


class FeeSettingsResponse(BaseModel):
    settings: FeeSettingsItem


class UpdateFeeSettingsRequest(BaseModel):
    upi_id: str = Field(default="", max_length=120)
    upi_payee_name: str = Field(default="", max_length=120)
    default_monthly_fee: float = Field(default=0, ge=0, le=500000)
    upi_qr_image_url: str = Field(default="", max_length=1000)
    auto_generate_monthly_fees: bool = False
    fee_due_day: int = Field(default=10, ge=1, le=28)
    institute_address: str = Field(default="", max_length=300)

    @field_validator("upi_id")
    @classmethod
    def validate_upi_id(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned and not _UPI_RE.match(cleaned):
            raise ValueError(
                "Please enter a valid UPI ID (e.g. apexcoaching@upi or 9876543210@ybl)"
            )
        return cleaned

    @field_validator("upi_qr_image_url")
    @classmethod
    def validate_qr_url(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned and not cleaned.startswith(("https://", "http://")):
            raise ValueError("QR image URL must be a valid https:// link")
        return cleaned


class StudentFeeItem(BaseModel):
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
    paid_amount: float = 0.0
    discount_amount: float = 0.0
    remaining_due: float = 0.0
    due_date: date
    status: FeeStatus
    paid_at: datetime | None = None
    payment_mode: PaymentMode = ""
    receipt_number: str = ""
    utr_number: str = ""
    payment_proof_url: str = ""
    proof_submitted_at: datetime | None = None
    batch_names: list[str] = Field(default_factory=list)
    notes: str = ""
    is_previous_session_due: bool = False
    session_label: str = ""
    created_at: datetime


class FeesSummary(BaseModel):
    total_collected: float
    total_pending: float
    upi_collected: float = 0.0
    cash_collected: float = 0.0
    bank_collected: float = 0.0
    paid_count: int
    pending_count: int
    verification_pending_count: int = 0


class FeesListResponse(BaseModel):
    settings: FeeSettingsItem
    summary: FeesSummary
    fees: list[StudentFeeItem]


class CreateFeeRequest(BaseModel):
    student_id: UUID
    fee_label: str = Field(min_length=2, max_length=120)
    billing_month: str = Field(default="", max_length=32)
    amount: float = Field(gt=0, le=500000)
    due_date: date = Field(default_factory=date.today)
    status: FeeStatus = "pending"
    payment_mode: PaymentMode = ""
    notes: str = Field(default="", max_length=300)

    @field_validator("fee_label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Fee description must be at least 2 characters long")
        return cleaned


class CreateBulkBatchFeeRequest(BaseModel):
    batch_id: UUID
    fee_label: str = Field(min_length=2, max_length=120)
    billing_month: str = Field(default="", max_length=32)
    amount: float = Field(gt=0, le=500000)
    due_date: date = Field(default_factory=date.today)
    notes: str = Field(default="", max_length=300)

    @field_validator("fee_label")
    @classmethod
    def clean_bulk_label(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Fee description must be at least 2 characters long")
        return cleaned


class CreateFeeResponse(BaseModel):
    fee: StudentFeeItem


class BulkCreateFeeResponse(BaseModel):
    created_count: int
    fees: list[StudentFeeItem]


class UpdateFeeStatusRequest(BaseModel):
    status: FeeStatus = "paid"
    payment_mode: PaymentMode = "upi"
    paid_amount_now: float | None = Field(default=None, ge=0, le=500000)
    discount_amount: float | None = Field(default=None, ge=0, le=500000)


class GenerateMonthlyFeesRequest(BaseModel):
    billing_month: str | None = Field(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class GenerateMonthlyFeesResponse(BaseModel):
    billing_month: str
    fee_label: str
    created_count: int
    skipped_existing_count: int
    skipped_no_fee_count: int
    fees: list[StudentFeeItem]


def _to_settings_item(record) -> FeeSettingsItem:  # noqa: ANN001
    return FeeSettingsItem(
        institute_id=record.institute_id,
        upi_id=record.upi_id,
        upi_payee_name=record.upi_payee_name,
        default_monthly_fee=record.default_monthly_fee,
        upi_qr_image_url=getattr(record, "upi_qr_image_url", ""),
        auto_generate_monthly_fees=bool(getattr(record, "auto_generate_monthly_fees", False)),
        fee_due_day=int(getattr(record, "fee_due_day", 10) or 10),
        institute_address=str(getattr(record, "institute_address", "") or ""),
    )


def _to_fee_item(r) -> StudentFeeItem:  # noqa: ANN001
    return StudentFeeItem(
        id=r.id,
        institute_id=r.institute_id,
        student_id=r.student_id,
        student_name=r.student_name,
        roll_number=r.roll_number,
        phone_e164=r.phone_e164,
        parent_name=r.parent_name,
        parent_phone_e164=r.parent_phone_e164,
        fee_label=r.fee_label,
        billing_month=r.billing_month,
        amount=r.amount,
        paid_amount=float(getattr(r, "paid_amount", 0.0) or 0.0),
        discount_amount=float(getattr(r, "discount_amount", 0.0) or 0.0),
        remaining_due=float(getattr(r, "remaining_due", 0.0) or 0.0),
        due_date=r.due_date,
        status=r.status,  # type: ignore[arg-type]
        paid_at=r.paid_at,
        payment_mode=r.payment_mode,  # type: ignore[arg-type]
        receipt_number=r.receipt_number,
        utr_number=r.utr_number,
        payment_proof_url=r.payment_proof_url,
        proof_submitted_at=r.proof_submitted_at,
        batch_names=r.batch_names,
        notes=r.notes,
        is_previous_session_due=bool(getattr(r, "is_previous_session_due", False)),
        session_label=str(getattr(r, "session_label", "") or ""),
        created_at=r.created_at,
    )


@router.get("/settings", response_model=FeeSettingsResponse)
async def read_fee_settings(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> FeeSettingsResponse:
    """Get institute UPI ID and default monthly fee settings."""
    record = await get_fee_settings(
        session,
        institute_id=ctx.institute_id,
        fallback_institute_name=ctx.institute_name,
    )
    return FeeSettingsResponse(settings=_to_settings_item(record))


@router.put("/settings", response_model=FeeSettingsResponse)
async def save_fee_settings(
    payload: UpdateFeeSettingsRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> FeeSettingsResponse:
    """Save institute UPI ID, payee name, QR URL, address, and auto-monthly fee settings."""
    accepted = inspect.signature(upsert_fee_settings).parameters
    optional_kwargs: dict[str, object] = {}
    if "auto_generate_monthly_fees" in accepted:
        optional_kwargs["auto_generate_monthly_fees"] = payload.auto_generate_monthly_fees
    if "fee_due_day" in accepted:
        optional_kwargs["fee_due_day"] = payload.fee_due_day
    if "institute_address" in accepted:
        optional_kwargs["institute_address"] = payload.institute_address

    record = await upsert_fee_settings(
        session,
        institute_id=ctx.institute_id,
        upi_id=payload.upi_id,
        upi_payee_name=payload.upi_payee_name or ctx.institute_name,
        default_monthly_fee=payload.default_monthly_fee,
        upi_qr_image_url=payload.upi_qr_image_url,
        **optional_kwargs,
    )
    return FeeSettingsResponse(settings=_to_settings_item(record))


@router.get("", response_model=FeesListResponse)
async def list_fees(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> FeesListResponse:
    """List all student fee entries, institute UPI settings, and summary totals."""
    settings_rec = await get_fee_settings(
        session,
        institute_id=ctx.institute_id,
        fallback_institute_name=ctx.institute_name,
    )
    if getattr(settings_rec, "auto_generate_monthly_fees", False):
        await generate_current_month_fees(
            session,
            institute_id=ctx.institute_id,
            created_by_user_id=ctx.user.user_id,
        )

    fee_records = await list_institute_fees(session, institute_id=ctx.institute_id)

    total_collected = round(sum(f.paid_amount for f in fee_records), 2)
    upi_collected = round(
        sum(
            f.paid_amount
            for f in fee_records
            if f.paid_amount > 0 and (f.payment_mode or "upi").lower() == "upi"
        ),
        2,
    )
    cash_collected = round(
        sum(
            f.paid_amount
            for f in fee_records
            if f.paid_amount > 0 and (f.payment_mode or "").lower() == "cash"
        ),
        2,
    )
    bank_collected = round(
        sum(
            f.paid_amount
            for f in fee_records
            if f.paid_amount > 0 and (f.payment_mode or "").lower() == "bank"
        ),
        2,
    )
    total_pending = round(
        sum(f.remaining_due for f in fee_records if f.status != "paid"), 2
    )
    paid_count = sum(1 for f in fee_records if f.status == "paid")
    verification_pending_count = sum(
        1 for f in fee_records if f.status == "verification_pending"
    )
    pending_count = sum(1 for f in fee_records if f.status in ("pending", "partial"))

    return FeesListResponse(
        settings=_to_settings_item(settings_rec),
        summary=FeesSummary(
            total_collected=total_collected,
            total_pending=total_pending,
            upi_collected=upi_collected,
            cash_collected=cash_collected,
            bank_collected=bank_collected,
            paid_count=paid_count,
            pending_count=pending_count,
            verification_pending_count=verification_pending_count,
        ),
        fees=[_to_fee_item(f) for f in fee_records],
    )


@router.post("/generate-monthly", response_model=GenerateMonthlyFeesResponse)
async def trigger_monthly_fee_generation(
    payload: GenerateMonthlyFeesRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GenerateMonthlyFeesResponse:
    """Generate pending monthly fees for all active students (deduplicated per student/month)."""
    result = await generate_current_month_fees(
        session,
        institute_id=ctx.institute_id,
        created_by_user_id=ctx.user.user_id,
        target_month=payload.billing_month,
    )
    return GenerateMonthlyFeesResponse(
        billing_month=result.billing_month,
        fee_label=result.fee_label,
        created_count=result.created_count,
        skipped_existing_count=result.skipped_existing_count,
        skipped_no_fee_count=result.skipped_no_fee_count,
        fees=[_to_fee_item(f) for f in result.fees],
    )


@router.post("", response_model=CreateFeeResponse, status_code=status.HTTP_201_CREATED)
async def add_student_fee(
    payload: CreateFeeRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateFeeResponse:
    """Create a fee entry for a single student."""
    try:
        record = await create_student_fee(
            session,
            institute_id=ctx.institute_id,
            student_id=payload.student_id,
            created_by_user_id=ctx.user.user_id,
            fee_label=payload.fee_label,
            billing_month=payload.billing_month,
            amount=payload.amount,
            due_date=payload.due_date,
            status=payload.status,
            payment_mode=payload.payment_mode,
            notes=payload.notes,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return CreateFeeResponse(fee=_to_fee_item(record))


@router.post("/bulk", response_model=BulkCreateFeeResponse, status_code=status.HTTP_201_CREATED)
async def add_bulk_batch_fees(
    payload: CreateBulkBatchFeeRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BulkCreateFeeResponse:
    """Create monthly/course fee entries for all students enrolled in a batch."""
    try:
        records = await create_bulk_batch_fees(
            session,
            institute_id=ctx.institute_id,
            batch_id=payload.batch_id,
            created_by_user_id=ctx.user.user_id,
            fee_label=payload.fee_label,
            billing_month=payload.billing_month,
            amount=payload.amount,
            due_date=payload.due_date,
            notes=payload.notes,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BulkCreateFeeResponse(
        created_count=len(records),
        fees=[_to_fee_item(r) for r in records],
    )


@router.patch("/{fee_id}/status", response_model=CreateFeeResponse)
async def patch_fee_status(
    fee_id: UUID,
    payload: UpdateFeeStatusRequest,
    request: Request,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateFeeResponse:
    """Mark a student fee as paid (with receipt number) or revert to pending."""
    try:
        record = await update_fee_status(
            session,
            institute_id=ctx.institute_id,
            fee_id=fee_id,
            status=payload.status,
            payment_mode=payload.payment_mode,
            paid_amount_now=payload.paid_amount_now,
            discount_amount=payload.discount_amount,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    if record.status == "paid":
        try:
            receipt_text = (
                f" Receipt: {record.receipt_number}" if record.receipt_number else ""
            )
            schedule_push_to_user(
                request,
                institute_id=ctx.institute_id,
                user_id=str(record.student_id),
                title="Fee Payment Approved",
                body=f"Your {record.fee_label} (₹{float(record.amount):.0f}) is verified.{receipt_text}",
                url="/fees",
            )
        except Exception:  # noqa: BLE001
            pass

    return CreateFeeResponse(fee=_to_fee_item(record))


@router.delete("/{fee_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_fee(
    fee_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a fee entry belonging to the current institute."""
    try:
        await delete_student_fee(
            session,
            institute_id=ctx.institute_id,
            fee_id=fee_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


class PublicFeePaymentResponse(BaseModel):
    student_name: str
    fee: StudentPortalFeeItem


@public_fees_router.get("/{fee_id}", response_model=PublicFeePaymentResponse)
async def read_public_fee_payment_page(
    fee_id: UUID,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PublicFeePaymentResponse:
    """Return fee invoice and dynamic UPI QR details for a shared WhatsApp payment link."""
    await set_rls_context(session, user_id=UUID(int=0), public_fee_id=fee_id)
    try:
        data = await get_public_fee_details(session, fee_id=fee_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return PublicFeePaymentResponse(
        student_name=data["student_name"],
        fee=StudentPortalFeeItem(**data["fee"]),
    )


@public_fees_router.post("/{fee_id}/proof", response_model=SubmitPaymentProofResponse)
async def submit_public_fee_proof(
    fee_id: UUID,
    payload: SubmitPaymentProofRequest,
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubmitPaymentProofResponse:
    """Allow parent/student to submit UTR or screenshot proof directly on shared payment page."""
    await set_rls_context(session, user_id=UUID(int=0), public_fee_id=fee_id)
    try:
        fee_dict = await submit_fee_payment_proof(
            session,
            fee_id=fee_id,
            utr_number=payload.utr_number,
            payment_proof_url=payload.payment_proof_url,
            is_public_link=True,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProofValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    try:
        student_name = (
            await session.execute(
                select(Student.full_name)
                .join(StudentFee, StudentFee.student_id == Student.id)
                .where(StudentFee.id == fee_id)
                .limit(1)
            )
        ).scalar_one_or_none() or "A student"
        inst_raw = fee_dict.get("institute_id")
        if inst_raw:
            amount_val = float(fee_dict.get("amount", 0))
            fee_label = str(fee_dict.get("fee_label") or "Fee")
            schedule_push_to_role(
                request,
                institute_id=UUID(str(inst_raw)),
                roles=("owner", "admin"),
                title="New Fee Payment Proof",
                body=f"{student_name} submitted ₹{amount_val:.0f} proof for {fee_label}.",
                url="/fees",
            )
    except Exception:  # noqa: BLE001
        pass

    return SubmitPaymentProofResponse(fee=StudentPortalFeeItem(**fee_dict))
