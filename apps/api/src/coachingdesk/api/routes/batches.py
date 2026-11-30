"""Batches and batch enrollment endpoints."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import (
    NotFoundError,
    create_batch,
    delete_batch,
    enroll_student_in_batch,
    list_batch_students,
    list_batches,
    update_batch,
)

router = APIRouter(prefix="/v1", tags=["batches"])


class BatchItem(BaseModel):
    id: UUID
    institute_id: UUID
    name: str
    subject: str
    schedule_text: str
    teacher_user_id: UUID | None = None
    teacher_name: str
    student_count: int
    monthly_fee: float | None = None


class BatchListResponse(BaseModel):
    batches: list[BatchItem]


class CreateBatchRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    subject: str = Field(min_length=2, max_length=80)
    schedule_text: str = Field(default="", max_length=160)
    teacher_user_id: UUID | None = None
    teacher_name: str = Field(default="", max_length=120)
    monthly_fee: float | None = Field(default=None, ge=0, le=500000)

    @field_validator("name", "subject")
    @classmethod
    def clean_required(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Kam se kam 2 characters zaroori hain")
        return cleaned


class BatchResponse(BaseModel):
    batch: BatchItem


class UpdateBatchRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    subject: str | None = Field(default=None, min_length=2, max_length=80)
    schedule_text: str | None = Field(default=None, max_length=160)
    monthly_fee: float | None = Field(default=None, ge=0, le=500000)
    teacher_user_id: UUID | None = None
    teacher_name: str | None = Field(default=None, max_length=120)

    @field_validator("name", "subject")
    @classmethod
    def clean_optional_required(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Kam se kam 2 characters zaroori hain")
        return cleaned


class EnrollStudentRequest(BaseModel):
    student_id: UUID


class BatchStudentItem(BaseModel):
    id: UUID
    full_name: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    roll_number: str


class BatchStudentsResponse(BaseModel):
    students: list[BatchStudentItem]


def _to_batch_item(record) -> BatchItem:  # noqa: ANN001
    return BatchItem(
        id=record.id,
        institute_id=record.institute_id,
        name=record.name,
        subject=record.subject,
        schedule_text=record.schedule_text,
        teacher_user_id=record.teacher_user_id,
        teacher_name=record.teacher_name,
        student_count=record.student_count,
        monthly_fee=record.monthly_fee,
    )


@router.get("/batches", response_model=BatchListResponse)
async def get_batches(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchListResponse:
    """List all active batches in the institute."""
    records = await list_batches(session, ctx.institute_id)
    return BatchListResponse(batches=[_to_batch_item(r) for r in records])


@router.post("/batches", response_model=BatchResponse, status_code=status.HTTP_201_CREATED)
async def add_batch(
    payload: CreateBatchRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchResponse:
    """Create a new batch in the institute."""
    record = await create_batch(
        session,
        institute_id=ctx.institute_id,
        name=payload.name,
        subject=payload.subject,
        schedule_text=payload.schedule_text,
        teacher_user_id=payload.teacher_user_id,
        teacher_name=payload.teacher_name,
        monthly_fee=payload.monthly_fee,
    )
    return BatchResponse(batch=_to_batch_item(record))


@router.patch("/batches/{batch_id}", response_model=BatchResponse)
async def edit_batch(
    batch_id: UUID,
    payload: UpdateBatchRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchResponse:
    """Update batch metadata, monthly fee, or assigned teacher."""
    try:
        record = await update_batch(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            name=payload.name,
            subject=payload.subject,
            schedule_text=payload.schedule_text,
            monthly_fee=payload.monthly_fee,
            update_monthly_fee="monthly_fee" in payload.model_fields_set,
            teacher_user_id=payload.teacher_user_id,
            teacher_name=payload.teacher_name,
            update_teacher=(
                "teacher_user_id" in payload.model_fields_set
                or "teacher_name" in payload.model_fields_set
            ),
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BatchResponse(batch=_to_batch_item(record))


@router.delete("/batches/{batch_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_batch(
    batch_id: UUID,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a batch and its enrollments."""
    try:
        await delete_batch(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/batches/{batch_id}/students", response_model=BatchStudentsResponse)
async def get_students_in_batch(
    batch_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchStudentsResponse:
    """List students enrolled in the given batch."""
    try:
        records = await list_batch_students(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BatchStudentsResponse(
        students=[
            BatchStudentItem(
                id=r.id,
                full_name=r.full_name,
                phone_e164=r.phone_e164,
                parent_name=r.parent_name,
                parent_phone_e164=r.parent_phone_e164,
                roll_number=r.roll_number,
            )
            for r in records
        ]
    )


@router.post("/batches/{batch_id}/students", status_code=status.HTTP_204_NO_CONTENT)
async def add_student_to_batch(
    batch_id: UUID,
    payload: EnrollStudentRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Enroll an existing student into a batch."""
    try:
        await enroll_student_in_batch(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            student_id=payload.student_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
