"""Weekly batch timetable endpoints."""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.models import Batch, BatchTimetableSlot

router = APIRouter(prefix="/v1", tags=["timetable"])

DayOfWeek = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

DAY_ORDER = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}


class TimetableSlotItem(BaseModel):
    id: UUID
    institute_id: UUID
    batch_id: UUID
    batch_name: str = ""
    day_of_week: DayOfWeek
    start_time: str
    end_time: str
    subject: str = ""
    teacher_name: str = ""


class TimetableListResponse(BaseModel):
    slots: list[TimetableSlotItem]


class CreateTimetableSlotRequest(BaseModel):
    day_of_week: DayOfWeek
    start_time: str = Field(min_length=4, max_length=16)
    end_time: str = Field(min_length=4, max_length=16)
    subject: str = Field(default="", max_length=80)
    teacher_name: str = Field(default="", max_length=120)

    @field_validator("start_time", "end_time")
    @classmethod
    def clean_time(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Time is required")
        return cleaned


class TimetableSlotResponse(BaseModel):
    slot: TimetableSlotItem


@router.get("/timetable", response_model=TimetableListResponse)
async def list_timetable_slots(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    batch_id: UUID | None = Query(default=None),
    day_of_week: DayOfWeek | None = Query(default=None),
) -> TimetableListResponse:
    """List weekly batch timetable slots for the active institute."""
    stmt = (
        select(BatchTimetableSlot, Batch.name)
        .join(Batch, BatchTimetableSlot.batch_id == Batch.id)
        .where(
            BatchTimetableSlot.institute_id == ctx.institute_id,
            Batch.is_active.is_(True),
        )
    )
    if batch_id is not None:
        stmt = stmt.where(BatchTimetableSlot.batch_id == batch_id)
    if day_of_week is not None:
        stmt = stmt.where(BatchTimetableSlot.day_of_week == day_of_week)

    rows = (await session.execute(stmt)).all()
    items = [
        TimetableSlotItem(
            id=slot.id,
            institute_id=slot.institute_id,
            batch_id=slot.batch_id,
            batch_name=batch_name or "",
            day_of_week=slot.day_of_week,  # type: ignore[arg-type]
            start_time=slot.start_time,
            end_time=slot.end_time,
            subject=slot.subject,
            teacher_name=slot.teacher_name,
        )
        for slot, batch_name in rows
    ]
    items.sort(key=lambda item: (DAY_ORDER.get(item.day_of_week, 9), item.start_time, item.batch_name))
    return TimetableListResponse(slots=items)


@router.post(
    "/batches/{batch_id}/timetable",
    response_model=TimetableSlotResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_batch_timetable_slot(
    batch_id: UUID,
    payload: CreateTimetableSlotRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> TimetableSlotResponse:
    """Create a weekly timetable slot for a batch."""
    batch = (
        await session.execute(
            select(Batch).where(
                Batch.id == batch_id,
                Batch.institute_id == ctx.institute_id,
                Batch.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if batch is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found")

    if payload.end_time <= payload.start_time:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="End time must be after start time",
        )

    now = datetime.now(UTC)
    slot = BatchTimetableSlot(
        id=uuid4(),
        institute_id=ctx.institute_id,
        batch_id=batch.id,
        day_of_week=payload.day_of_week,
        start_time=payload.start_time,
        end_time=payload.end_time,
        subject=payload.subject.strip()[:80] or batch.subject,
        teacher_name=payload.teacher_name.strip()[:120] or batch.teacher_name,
        created_at=now,
        updated_at=now,
    )
    session.add(slot)
    await session.flush()

    return TimetableSlotResponse(
        slot=TimetableSlotItem(
            id=slot.id,
            institute_id=slot.institute_id,
            batch_id=slot.batch_id,
            batch_name=batch.name,
            day_of_week=slot.day_of_week,  # type: ignore[arg-type]
            start_time=slot.start_time,
            end_time=slot.end_time,
            subject=slot.subject,
            teacher_name=slot.teacher_name,
        )
    )


@router.delete("/timetable/{slot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_timetable_slot(
    slot_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a weekly timetable slot."""
    res = await session.execute(
        delete(BatchTimetableSlot).where(
            BatchTimetableSlot.id == slot_id,
            BatchTimetableSlot.institute_id == ctx.institute_id,
        )
    )
    if res.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Timetable slot not found")
