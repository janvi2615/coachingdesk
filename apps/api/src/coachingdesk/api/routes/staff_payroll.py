"""Strict Owner-Only staff daily attendance & auto-deducting payroll ledger endpoints."""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import NotFoundError, ValidationError
from coachingdesk.db.payroll_enquiries_repo import (
    StaffPayrollRow,
    get_monthly_payroll_ledger,
    get_my_staff_payroll,
    get_staff_attendance_for_date,
    upsert_staff_attendance,
    upsert_staff_compensation,
    upsert_staff_payroll_record,
)

router = APIRouter(prefix="/v1", tags=["staff-payroll"])

StaffAttendanceStatus = Literal["present", "absent", "half_day", "paid_leave"]
SalaryType = Literal["fixed_monthly", "per_class"]
PayrollStatus = Literal["pending", "paid"]
PayrollPaymentMode = Literal["", "cash", "upi", "bank_transfer", "cheque"]


def require_strict_owner(
    ctx: Annotated[InstituteContext, Depends(require_roles("owner"))],
) -> InstituteContext:
    """Block all non-owner roles AND block Owners who switched into Teacher View."""
    if ctx.teacher_mode:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff attendance and payroll are only available in Owner View",
        )
    return ctx


class StaffAttendanceItem(BaseModel):
    staff_id: UUID
    full_name: str
    role: str
    phone_e164: str
    attendance_date: date
    status: StaffAttendanceStatus | None = None
    classes_taken: int = 1
    notes: str = ""


class StaffAttendanceResponse(BaseModel):
    attendance_date: date
    entries: list[StaffAttendanceItem]


class StaffAttendanceEntryInput(BaseModel):
    staff_id: UUID
    status: StaffAttendanceStatus
    classes_taken: int = Field(default=1, ge=0, le=20)
    notes: str = Field(default="", max_length=500)


class SaveStaffAttendanceRequest(BaseModel):
    attendance_date: date
    entries: list[StaffAttendanceEntryInput] = Field(min_length=1, max_length=200)


class UpdateStaffCompensationRequest(BaseModel):
    salary_type: SalaryType = "fixed_monthly"
    monthly_salary: float = Field(default=0, ge=0, le=5000000)
    per_class_rate: float = Field(default=0, ge=0, le=100000)
    free_paid_leaves_per_month: int = Field(default=0, ge=0, le=31)


class UpdateStaffPayrollRequest(BaseModel):
    payroll_month: str = Field(pattern=r"^\d{4}-\d{2}$")
    advance_paid: float | None = Field(default=None, ge=0, le=5000000)
    status: PayrollStatus | None = None
    paid_date: date | None = None
    payment_mode: PayrollPaymentMode | None = None
    notes: str | None = Field(default=None, max_length=500)


class StaffPayrollItem(BaseModel):
    staff_id: UUID
    full_name: str
    role: str
    email: str
    phone_e164: str
    payroll_month: str
    days_in_month: int
    salary_type: SalaryType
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
    status: PayrollStatus
    paid_date: date | None = None
    payment_mode: str = ""
    notes: str = ""


class StaffPayrollSummary(BaseModel):
    payroll_month: str
    total_base_salary: float
    total_deductions: float
    total_advances: float
    total_net_payable: float
    total_paid: float
    pending_count: int
    paid_count: int


class StaffPayrollLedgerResponse(BaseModel):
    payroll_month: str
    summary: StaffPayrollSummary
    rows: list[StaffPayrollItem]


@router.get("/staff/attendance", response_model=StaffAttendanceResponse)
async def fetch_staff_attendance(
    ctx: Annotated[InstituteContext, Depends(require_strict_owner)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    attendance_date: Annotated[date | None, Query(alias="date")] = None,
) -> StaffAttendanceResponse:
    """Return daily attendance for all non-owner staff members (Owner View only)."""
    target_date = attendance_date or date.today()
    rows = await get_staff_attendance_for_date(
        session,
        institute_id=ctx.institute_id,
        attendance_date=target_date,
    )
    return StaffAttendanceResponse(
        attendance_date=target_date,
        entries=[
            StaffAttendanceItem(
                staff_id=r.staff_id,
                full_name=r.full_name,
                role=r.role,
                phone_e164=r.phone_e164,
                attendance_date=r.attendance_date,
                status=r.status,  # type: ignore[arg-type]
                classes_taken=r.classes_taken,
                notes=r.notes,
            )
            for r in rows
        ],
    )


@router.put("/staff/attendance", response_model=StaffAttendanceResponse)
async def save_staff_attendance(
    payload: SaveStaffAttendanceRequest,
    ctx: Annotated[InstituteContext, Depends(require_strict_owner)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StaffAttendanceResponse:
    """Save or update daily staff attendance (Owner View only)."""
    try:
        rows = await upsert_staff_attendance(
            session,
            institute_id=ctx.institute_id,
            attendance_date=payload.attendance_date,
            entries=[entry.model_dump() for entry in payload.entries],
            marked_by_user_id=ctx.user.user_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return StaffAttendanceResponse(
        attendance_date=payload.attendance_date,
        entries=[
            StaffAttendanceItem(
                staff_id=r.staff_id,
                full_name=r.full_name,
                role=r.role,
                phone_e164=r.phone_e164,
                attendance_date=r.attendance_date,
                status=r.status,  # type: ignore[arg-type]
                classes_taken=r.classes_taken,
                notes=r.notes,
            )
            for r in rows
        ],
    )


def _to_payroll_item(r: StaffPayrollRow) -> StaffPayrollItem:
    return StaffPayrollItem(
        staff_id=r.staff_id,
        full_name=r.full_name,
        role=r.role,
        email=r.email,
        phone_e164=r.phone_e164,
        payroll_month=r.payroll_month,
        days_in_month=r.days_in_month,
        salary_type=r.salary_type,  # type: ignore[arg-type]
        monthly_salary=r.monthly_salary,
        per_class_rate=r.per_class_rate,
        free_paid_leaves_per_month=r.free_paid_leaves_per_month,
        per_day_rate=r.per_day_rate,
        present_days=r.present_days,
        absent_days=r.absent_days,
        half_days=r.half_days,
        paid_leave_days=r.paid_leave_days,
        classes_taken_total=r.classes_taken_total,
        excess_absent_days=r.excess_absent_days,
        base_salary=r.base_salary,
        deduction_amount=r.deduction_amount,
        advance_paid=r.advance_paid,
        net_payable=r.net_payable,
        status=r.status,  # type: ignore[arg-type]
        paid_date=r.paid_date,
        payment_mode=r.payment_mode,
        notes=r.notes,
    )


@router.get("/staff/my-payroll", response_model=StaffPayrollItem)
async def fetch_my_staff_payroll(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("faculty", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    month: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}$")] = None,
) -> StaffPayrollItem:
    """Return ONLY the authenticated non-owner staff member's own monthly salary & attendance."""
    target_month = month or date.today().strftime("%Y-%m")
    try:
        row = await get_my_staff_payroll(
            session,
            institute_id=ctx.institute_id,
            user_id=ctx.user.user_id,
            payroll_month=target_month,
            user_email=ctx.user.email,
            user_phone=ctx.user.phone,
            user_full_name=ctx.user.full_name,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return _to_payroll_item(row)


@router.get("/staff/payroll", response_model=StaffPayrollLedgerResponse)
async def fetch_staff_payroll_ledger(
    ctx: Annotated[InstituteContext, Depends(require_strict_owner)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    month: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}$")] = None,
) -> StaffPayrollLedgerResponse:
    """Compute monthly payroll ledger with automatic absent/half-day deductions (Owner View only)."""
    target_month = month or date.today().strftime("%Y-%m")
    try:
        rows = await get_monthly_payroll_ledger(
            session,
            institute_id=ctx.institute_id,
            payroll_month=target_month,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    total_base = round(sum(r.base_salary for r in rows), 2)
    total_deductions = round(sum(r.deduction_amount for r in rows), 2)
    total_advances = round(sum(r.advance_paid for r in rows), 2)
    total_net = round(sum(r.net_payable for r in rows), 2)
    total_paid = round(sum(r.net_payable for r in rows if r.status == "paid"), 2)
    paid_count = sum(1 for r in rows if r.status == "paid")
    pending_count = sum(1 for r in rows if r.status != "paid")

    return StaffPayrollLedgerResponse(
        payroll_month=target_month,
        summary=StaffPayrollSummary(
            payroll_month=target_month,
            total_base_salary=total_base,
            total_deductions=total_deductions,
            total_advances=total_advances,
            total_net_payable=total_net,
            total_paid=total_paid,
            pending_count=pending_count,
            paid_count=paid_count,
        ),
        rows=[_to_payroll_item(r) for r in rows],
    )


@router.put("/staff/{staff_id}/compensation", status_code=status.HTTP_204_NO_CONTENT)
async def update_staff_compensation(
    staff_id: UUID,
    payload: UpdateStaffCompensationRequest,
    ctx: Annotated[InstituteContext, Depends(require_strict_owner)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Save salary structure & free paid leaves for a staff member (Owner View only)."""
    try:
        await upsert_staff_compensation(
            session,
            institute_id=ctx.institute_id,
            staff_id=staff_id,
            salary_type=payload.salary_type,
            monthly_salary=payload.monthly_salary,
            per_class_rate=payload.per_class_rate,
            free_paid_leaves_per_month=payload.free_paid_leaves_per_month,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.put("/staff/{staff_id}/payroll", status_code=status.HTTP_204_NO_CONTENT)
async def update_staff_payroll(
    staff_id: UUID,
    payload: UpdateStaffPayrollRequest,
    ctx: Annotated[InstituteContext, Depends(require_strict_owner)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Update advance paid, payment status, date, and mode for a month (Owner View only)."""
    try:
        await upsert_staff_payroll_record(
            session,
            institute_id=ctx.institute_id,
            staff_id=staff_id,
            payroll_month=payload.payroll_month,
            advance_paid=payload.advance_paid,
            payroll_status=payload.status,
            paid_date=payload.paid_date,
            payment_mode=payload.payment_mode,
            notes=payload.notes,
            paid_by_user_id=ctx.user.user_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
