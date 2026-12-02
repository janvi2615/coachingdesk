"""Student & parent portal endpoints."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_current_user, get_user_db_session
from coachingdesk.api.routes.ai_papers import PracticeQuestionItem
from coachingdesk.core.errors import ApiCodeError
from coachingdesk.core.security import AuthenticatedUser
from coachingdesk.db.models import BatchTimetableSlot, Student, StudentFee
from coachingdesk.db.operations_repo import ConflictError, NotFoundError, get_student_overview
from coachingdesk.db.stage4_repo import ValidationError as ProofValidationError
from coachingdesk.db.stage4_repo import submit_fee_payment_proof
from coachingdesk.db.subscriptions_repo import is_student_portal_blocked
from coachingdesk.services.push_notifications import schedule_push_to_role

router = APIRouter(prefix="/v1/student", tags=["student"])


class StudentAttendanceSummary(BaseModel):
    total_classes: int
    present_count: int
    late_count: int
    absent_count: int
    percentage: int


class StudentBatchItem(BaseModel):
    id: str
    institute_name: str
    name: str
    subject: str
    schedule_text: str
    teacher_name: str


class StudentTestResultItem(BaseModel):
    test_id: str
    batch_id: str
    batch_name: str
    title: str
    subject: str = ""
    test_date: str
    marks_obtained: float
    max_marks: float
    percentage: int
    remarks: str


class StudentMaterialItem(BaseModel):
    id: str
    batch_id: str
    batch_name: str
    title: str
    material_type: str
    description: str
    resource_url: str
    created_at: str


class StudentPortalFeeItem(BaseModel):
    id: str
    institute_id: str
    institute_name: str
    institute_address: str = ""
    upi_id: str
    upi_payee_name: str
    upi_qr_image_url: str = ""
    fee_label: str
    billing_month: str
    amount: float
    paid_amount: float = 0.0
    discount_amount: float = 0.0
    remaining_due: float = 0.0
    due_date: str
    status: str
    paid_at: str | None = None
    payment_mode: str = ""
    receipt_number: str = ""
    utr_number: str = ""
    payment_proof_url: str = ""
    proof_submitted_at: str | None = None
    batch_names: list[str] = Field(default_factory=list)
    notes: str = ""
    is_previous_session_due: bool = False
    session_label: str = ""


class SubmitPaymentProofRequest(BaseModel):
    utr_number: str = Field(default="", max_length=64)
    payment_proof_url: str = Field(default="", max_length=1000)


class SubmitPaymentProofResponse(BaseModel):
    fee: StudentPortalFeeItem


class StudentPracticePaperItem(BaseModel):
    id: str
    batch_id: str
    batch_name: str
    title: str
    class_level: str
    subject: str
    topic: str
    question_type: str
    difficulty: str
    total_marks: int
    questions: list[PracticeQuestionItem]
    question_count: int = 0
    generator_source: str
    paper_mode: str = "practice"
    answer_key_released: bool = False
    answer_key_visible: bool = True
    scheduled_start_at: str | None = None
    scheduled_end_at: str | None = None
    status: str = "open"
    is_locked: bool = False
    lock_reason: str | None = None
    server_now: str | None = None
    created_at: str


class StudentNoticeItem(BaseModel):
    id: str
    batch_id: str | None = None
    batch_name: str = "All Batches"
    title: str
    message: str
    priority: str = "general"
    created_by_name: str = ""
    created_at: str


class StudentTimetableSlotItem(BaseModel):
    id: str
    batch_id: str
    batch_name: str = ""
    day_of_week: str
    start_time: str
    end_time: str
    subject: str = ""
    teacher_name: str = ""


class StudentOverviewResponse(BaseModel):
    student_id: str | None = None
    institute_id: str | None = None
    institute_name: str = ""
    student_name: str | None = None
    phone_e164: str | None = None
    roll_number: str = ""
    course: str = ""
    parent_name: str = ""
    parent_phone_e164: str = ""
    login_pin: str = ""
    attendance_summary: StudentAttendanceSummary
    batches: list[StudentBatchItem]
    marks: list[StudentTestResultItem]
    materials: list[StudentMaterialItem]
    fees: list[StudentPortalFeeItem] = []
    practice_papers: list[StudentPracticePaperItem] = []
    notices: list[StudentNoticeItem] = []
    timetable_slots: list[StudentTimetableSlotItem] = []
    academic_history: list[dict[str, Any]] = []
    portal_unavailable: bool = False


@router.get("/overview", response_model=StudentOverviewResponse)
async def read_student_overview(
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_user_db_session)],
) -> StudentOverviewResponse:
    """Return attendance %, test marks, batches, and notes for the signed-in student."""
    blocked = await is_student_portal_blocked(
        session,
        user_id=current_user.user_id,
        user_phone=current_user.phone,
        institute_id=current_user.institute_id,
    )
    if blocked:
        return StudentOverviewResponse(
            attendance_summary=StudentAttendanceSummary(
                total_classes=0,
                present_count=0,
                late_count=0,
                absent_count=0,
                percentage=0,
            ),
            batches=[],
            marks=[],
            materials=[],
            portal_unavailable=True,
        )

    kwargs: dict[str, object] = {
        "user_id": current_user.user_id,
        "phone_e164": current_user.phone,
    }
    if current_user.institute_id is not None:
        kwargs["institute_id"] = current_user.institute_id
    if current_user.student_id is not None:
        kwargs["student_id"] = current_user.student_id
    data = await get_student_overview(session, **kwargs)  # type: ignore[arg-type]
    batch_rows = data.get("batches") or []
    batch_name_by_id = {str(b["id"]): str(b.get("name", "")) for b in batch_rows}
    if batch_name_by_id:
        try:
            batch_uuids = [UUID(bid) for bid in batch_name_by_id]
            slot_rows = (
                await session.execute(
                    select(BatchTimetableSlot).where(BatchTimetableSlot.batch_id.in_(batch_uuids))
                )
            ).scalars().all()
            day_order = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
            sorted_slots = sorted(
                slot_rows,
                key=lambda s: (day_order.get(s.day_of_week, 9), s.start_time),
            )
            data["timetable_slots"] = [
                {
                    "id": str(s.id),
                    "batch_id": str(s.batch_id),
                    "batch_name": batch_name_by_id.get(str(s.batch_id), ""),
                    "day_of_week": s.day_of_week,
                    "start_time": s.start_time,
                    "end_time": s.end_time,
                    "subject": s.subject,
                    "teacher_name": s.teacher_name,
                }
                for s in sorted_slots
            ]
        except Exception:  # noqa: BLE001
            data["timetable_slots"] = []
    else:
        data["timetable_slots"] = []
    return StudentOverviewResponse(**data)  # type: ignore[arg-type]


@router.post("/fees/{fee_id}/proof", response_model=SubmitPaymentProofResponse)
async def submit_student_fee_proof(
    fee_id: UUID,
    payload: SubmitPaymentProofRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_user_db_session)],
) -> SubmitPaymentProofResponse:
    """Submit a 12-digit UTR or screenshot URL for a student's fee."""
    blocked = await is_student_portal_blocked(
        session,
        user_id=current_user.user_id,
        user_phone=current_user.phone,
        institute_id=current_user.institute_id,
    )
    if blocked:
        raise ApiCodeError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INSTITUTE_SUBSCRIPTION_EXPIRED",
            message="Portal is currently unavailable.",
        )

    try:
        proof_kwargs: dict[str, object] = {
            "fee_id": fee_id,
            "utr_number": payload.utr_number,
            "payment_proof_url": payload.payment_proof_url,
            "user_id": current_user.user_id,
            "phone_e164": current_user.phone,
            "is_public_link": False,
        }
        if current_user.institute_id is not None:
            proof_kwargs["institute_id"] = current_user.institute_id
        if current_user.student_id is not None:
            proof_kwargs["student_id"] = current_user.student_id
        fee_dict = await submit_fee_payment_proof(session, **proof_kwargs)  # type: ignore[arg-type]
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
        ).scalar_one_or_none() or current_user.full_name or "A student"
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
