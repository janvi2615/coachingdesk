"""10-second batch attendance endpoints."""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import (
    NotFoundError,
    get_batch_attendance,
    save_batch_attendance,
)

router = APIRouter(prefix="/v1", tags=["attendance"])

AttendanceStatus = Literal["present", "absent", "late"]


class AttendanceEntryItem(BaseModel):
    student_id: UUID
    full_name: str
    roll_number: str
    phone_e164: str
    parent_name: str
    parent_phone_e164: str
    status: AttendanceStatus


class BatchAttendanceResponse(BaseModel):
    batch_id: UUID
    attendance_date: date
    entries: list[AttendanceEntryItem]


class SaveAttendanceEntry(BaseModel):
    student_id: UUID
    status: AttendanceStatus


class SaveBatchAttendanceRequest(BaseModel):
    attendance_date: date
    entries: list[SaveAttendanceEntry]


@router.get("/batches/{batch_id}/attendance", response_model=BatchAttendanceResponse)
async def read_batch_attendance(
    batch_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    attendance_date: Annotated[date | None, Query(alias="date")] = None,
) -> BatchAttendanceResponse:
    """Return all batch students with their saved attendance status for the given date."""
    target_date = attendance_date or date.today()
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        entries = await get_batch_attendance(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            attendance_date=target_date,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return BatchAttendanceResponse(
        batch_id=batch_id,
        attendance_date=target_date,
        entries=[
            AttendanceEntryItem(
                student_id=e.student_id,
                full_name=e.full_name,
                roll_number=e.roll_number,
                phone_e164=e.phone_e164,
                parent_name=e.parent_name,
                parent_phone_e164=e.parent_phone_e164,
                status=e.status,  # type: ignore[arg-type]
            )
            for e in entries
        ],
    )


@router.put("/batches/{batch_id}/attendance", response_model=BatchAttendanceResponse)
async def upsert_batch_attendance(
    batch_id: UUID,
    payload: SaveBatchAttendanceRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchAttendanceResponse:
    """Save or update attendance for all students in a batch on a single date."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        entries = await save_batch_attendance(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            attendance_date=payload.attendance_date,
            marked_by_user_id=ctx.user.user_id,
            entries=[(item.student_id, item.status) for item in payload.entries],
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return BatchAttendanceResponse(
        batch_id=batch_id,
        attendance_date=payload.attendance_date,
        entries=[
            AttendanceEntryItem(
                student_id=e.student_id,
                full_name=e.full_name,
                roll_number=e.roll_number,
                phone_e164=e.phone_e164,
                parent_name=e.parent_name,
                parent_phone_e164=e.parent_phone_e164,
                status=e.status,  # type: ignore[arg-type]
            )
            for e in entries
        ],
    )
