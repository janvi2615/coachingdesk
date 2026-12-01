"""Student directory and admission endpoints."""

import inspect
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import (
    ConflictError,
    InvalidPhoneError,
    NotFoundError,
    create_student,
    delete_student,
    list_students,
    update_student,
)

router = APIRouter(prefix="/v1", tags=["students"])


class StudentItem(BaseModel):
    id: UUID
    institute_id: UUID
    full_name: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    roll_number: str
    course: str = ""
    monthly_fee: float | None = None
    login_pin: str = ""
    batch_ids: list[UUID]
    attendance_percentage: int | None = None
    attendance_present: int = 0
    attendance_total: int = 0


class StudentListResponse(BaseModel):
    students: list[StudentItem]


class CreateStudentRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=8, max_length=24)
    parent_name: str = Field(default="", max_length=120)
    parent_phone: str = Field(default="", max_length=24)
    roll_number: str = Field(default="", max_length=40)
    course: str = Field(default="", max_length=120)
    monthly_fee: float | None = Field(default=None, ge=0, le=500000)
    batch_id: UUID | None = None

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Student name must be at least 2 characters long")
        return cleaned


class UpdateStudentRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = Field(default=None, min_length=8, max_length=24)
    parent_name: str | None = Field(default=None, max_length=120)
    parent_phone: str | None = Field(default=None, max_length=24)
    roll_number: str | None = Field(default=None, max_length=40)
    course: str | None = Field(default=None, max_length=120)
    monthly_fee: float | None = Field(default=None, ge=0, le=500000)
    clear_monthly_fee: bool = False
    batch_ids: list[UUID] | None = None

    @field_validator("full_name")
    @classmethod
    def clean_optional_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Student name must be at least 2 characters long")
        return cleaned


class CreateStudentResponse(BaseModel):
    student: StudentItem


def _to_student_item(record) -> StudentItem:  # noqa: ANN001
    return StudentItem(
        id=record.id,
        institute_id=record.institute_id,
        full_name=record.full_name,
        phone_e164=record.phone_e164,
        parent_name=record.parent_name,
        parent_phone_e164=record.parent_phone_e164,
        roll_number=record.roll_number,
        course=getattr(record, "course", ""),
        monthly_fee=getattr(record, "monthly_fee", None),
        login_pin=record.login_pin,
        batch_ids=record.batch_ids,
        attendance_percentage=getattr(record, "attendance_percentage", None),
        attendance_present=getattr(record, "attendance_present", 0),
        attendance_total=getattr(record, "attendance_total", 0),
    )


@router.get("/students", response_model=StudentListResponse)
async def get_students(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StudentListResponse:
    """List active students (filtered to teacher's assigned batches when in teacher mode)."""
    teacher_uid = ctx.teacher_filter_user_id
    if teacher_uid is not None:
        records = await list_students(session, ctx.institute_id, teacher_user_id=teacher_uid)
    else:
        records = await list_students(session, ctx.institute_id)
    return StudentListResponse(students=[_to_student_item(r) for r in records])


@router.post("/students", response_model=CreateStudentResponse, status_code=status.HTTP_201_CREATED)
async def add_student(
    payload: CreateStudentRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateStudentResponse:
    """Register a student and optionally enroll them into a batch."""
    try:
        create_kwargs: dict[str, object] = {}
        if "monthly_fee" in inspect.signature(create_student).parameters:
            create_kwargs["monthly_fee"] = payload.monthly_fee
        record = await create_student(
            session,
            institute_id=ctx.institute_id,
            full_name=payload.full_name,
            phone_raw=payload.phone,
            parent_name=payload.parent_name,
            parent_phone_raw=payload.parent_phone,
            roll_number=payload.roll_number,
            course=payload.course,
            batch_id=payload.batch_id,
            **create_kwargs,  # type: ignore[arg-type]
        )
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    return CreateStudentResponse(student=_to_student_item(record))


@router.patch("/students/{student_id}", response_model=CreateStudentResponse)
async def edit_student(
    student_id: UUID,
    payload: UpdateStudentRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateStudentResponse:
    """Update student profile details and batch enrollments."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    update_params = inspect.signature(update_student).parameters
    if "monthly_fee" in update_params and payload.monthly_fee is not None:
        kwargs["monthly_fee"] = payload.monthly_fee
    if "clear_monthly_fee" in update_params and payload.clear_monthly_fee:
        kwargs["clear_monthly_fee"] = True
    try:
        record = await update_student(
            session,
            institute_id=ctx.institute_id,
            student_id=student_id,
            full_name=payload.full_name,
            phone_raw=payload.phone,
            parent_name=payload.parent_name,
            parent_phone_raw=payload.parent_phone,
            roll_number=payload.roll_number,
            course=payload.course,
            batch_ids=(
                payload.batch_ids
                if "batch_ids" in payload.model_fields_set
                else None
            ),
            **kwargs,  # type: ignore[arg-type]
        )
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return CreateStudentResponse(student=_to_student_item(record))


@router.delete("/students/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_student(
    student_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a student and remove their batch enrollments."""
    try:
        await delete_student(
            session,
            institute_id=ctx.institute_id,
            student_id=student_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
