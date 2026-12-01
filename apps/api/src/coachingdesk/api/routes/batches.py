"""Batches and batch enrollment endpoints."""

from datetime import datetime
from typing import Annotated, Any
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
from coachingdesk.db.stage4_repo import (
    list_academic_history,
    promote_batch_and_archive_session,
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
            raise ValueError("Must be at least 2 characters long")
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
            raise ValueError("Must be at least 2 characters long")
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
    """List active batches in the institute (filtered to assigned teacher in teacher mode)."""
    teacher_uid = ctx.teacher_filter_user_id
    if teacher_uid is not None:
        records = await list_batches(session, ctx.institute_id, teacher_user_id=teacher_uid)
    else:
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
    teacher_uid = ctx.teacher_filter_user_id
    try:
        kwargs: dict[str, object] = {}
        if teacher_uid is not None:
            kwargs["teacher_user_id"] = teacher_uid
        records = await list_batch_students(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            **kwargs,  # type: ignore[arg-type]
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


class PromoteBatchRequest(BaseModel):
    new_name: str = Field(min_length=2, max_length=120)
    new_monthly_fee: float | None = Field(default=None, ge=0, le=500000)
    teacher_user_id: UUID | None = None
    teacher_name: str | None = Field(default=None, max_length=120)
    schedule_text: str | None = Field(default=None, max_length=160)
    student_ids: list[UUID] | None = None
    session_label: str = Field(default="", max_length=120)
    archive_prior_session: bool = True

    @field_validator("new_name")
    @classmethod
    def clean_new_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("New batch/class name must be at least 2 characters long")
        return cleaned


class PromoteBatchResponse(BaseModel):
    batch: BatchItem
    promoted_student_count: int
    archived_session_id: UUID | None = None
    session_label: str
    carried_dues_count: int
    carried_dues_total: float


class AcademicHistoryItem(BaseModel):
    id: UUID
    institute_id: UUID
    batch_id: UUID | None = None
    session_label: str
    old_batch_name: str
    new_batch_name: str
    archived_at: datetime
    summary: dict[str, Any] = Field(default_factory=dict)


class AcademicHistoryListResponse(BaseModel):
    history: list[AcademicHistoryItem]


@router.post("/batches/{batch_id}/promote", response_model=PromoteBatchResponse)
async def promote_batch_endpoint(
    batch_id: UUID,
    payload: PromoteBatchRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PromoteBatchResponse:
    """Promote a batch in 1 click, archive prior session data, reset attendance, and carry unpaid dues."""
    try:
        result = await promote_batch_and_archive_session(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            promoted_by_user_id=ctx.user.user_id,
            new_name=payload.new_name,
            new_monthly_fee=payload.new_monthly_fee,
            update_monthly_fee="new_monthly_fee" in payload.model_fields_set,
            teacher_user_id=payload.teacher_user_id,
            teacher_name=payload.teacher_name,
            update_teacher=(
                "teacher_user_id" in payload.model_fields_set
                or "teacher_name" in payload.model_fields_set
            ),
            schedule_text=payload.schedule_text,
            student_ids=payload.student_ids,
            session_label=payload.session_label,
            archive_prior_session=payload.archive_prior_session,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return PromoteBatchResponse(
        batch=_to_batch_item(result.batch),
        promoted_student_count=result.promoted_student_count,
        archived_session_id=result.archived_session_id,
        session_label=result.session_label,
        carried_dues_count=result.carried_dues_count,
        carried_dues_total=result.carried_dues_total,
    )


@router.get("/academic-history", response_model=AcademicHistoryListResponse)
async def get_academic_history_endpoint(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AcademicHistoryListResponse:
    """List read-only archived academic session history for the institute."""
    records = await list_academic_history(session, institute_id=ctx.institute_id)
    return AcademicHistoryListResponse(
        history=[
            AcademicHistoryItem(
                id=r.id,
                institute_id=r.institute_id,
                batch_id=r.batch_id,
                session_label=r.session_label,
                old_batch_name=r.old_batch_name,
                new_batch_name=r.new_batch_name,
                archived_at=r.archived_at,
                summary=r.summary,
            )
            for r in records
        ]
    )
