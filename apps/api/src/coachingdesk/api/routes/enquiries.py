"""Admission enquiries & lead tracking endpoints."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import InvalidPhoneError, NotFoundError, ValidationError
from coachingdesk.db.payroll_enquiries_repo import (
    create_enquiry,
    delete_enquiry,
    list_enquiries,
    update_enquiry,
)

router = APIRouter(prefix="/v1", tags=["enquiries"])

EnquiryStatus = Literal["new", "demo_scheduled", "follow_up", "converted", "lost", "closed"]


class EnquiryItem(BaseModel):
    id: UUID
    institute_id: UUID
    student_name: str
    parent_phone: str
    class_level: str = ""
    interested_batch_id: UUID | None = None
    target_batch_id: UUID | None = None
    interested_batch_name: str = ""
    demo_date: date | None = None
    follow_up_date: date | None = None
    status: EnquiryStatus
    notes: str = ""
    created_at: datetime
    updated_at: datetime


class EnquiryListResponse(BaseModel):
    enquiries: list[EnquiryItem]


class CreateEnquiryRequest(BaseModel):
    student_name: str = Field(min_length=2, max_length=120)
    parent_phone: str = Field(default="", max_length=24)
    class_level: str = Field(default="", max_length=80)
    interested_batch_id: UUID | None = None
    target_batch_id: UUID | None = None
    demo_date: date | None = None
    follow_up_date: date | None = None
    status: EnquiryStatus = "new"
    notes: str = Field(default="", max_length=1000)

    @field_validator("student_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Student name must be at least 2 characters long")
        return cleaned


class UpdateEnquiryRequest(BaseModel):
    student_name: str | None = Field(default=None, min_length=2, max_length=120)
    parent_phone: str | None = Field(default=None, max_length=24)
    class_level: str | None = Field(default=None, max_length=80)
    interested_batch_id: UUID | None = None
    target_batch_id: UUID | None = None
    clear_interested_batch: bool = False
    demo_date: date | None = None
    clear_demo_date: bool = False
    follow_up_date: date | None = None
    clear_follow_up_date: bool = False
    status: EnquiryStatus | None = None
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("student_name")
    @classmethod
    def clean_optional_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Student name must be at least 2 characters long")
        return cleaned


class EnquiryResponse(BaseModel):
    enquiry: EnquiryItem


def _to_item(row) -> EnquiryItem:  # noqa: ANN001
    return EnquiryItem(
        id=row.id,
        institute_id=row.institute_id,
        student_name=row.student_name,
        parent_phone=row.parent_phone,
        class_level=getattr(row, "class_level", "") or "",
        interested_batch_id=row.interested_batch_id,
        target_batch_id=row.interested_batch_id,
        interested_batch_name=row.interested_batch_name,
        demo_date=getattr(row, "demo_date", None),
        follow_up_date=row.follow_up_date,
        status=row.status,
        notes=row.notes,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@router.get("/enquiries", response_model=EnquiryListResponse)
async def get_enquiries(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> EnquiryListResponse:
    """List admission enquiries for this institute."""
    rows = await list_enquiries(session, institute_id=ctx.institute_id)
    return EnquiryListResponse(enquiries=[_to_item(r) for r in rows])


@router.post("/enquiries", response_model=EnquiryResponse, status_code=status.HTTP_201_CREATED)
async def add_enquiry(
    payload: CreateEnquiryRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> EnquiryResponse:
    """Create a new walk-in or phone admission enquiry."""
    try:
        row = await create_enquiry(
            session,
            institute_id=ctx.institute_id,
            student_name=payload.student_name,
            parent_phone=payload.parent_phone,
            class_level=payload.class_level,
            interested_batch_id=payload.target_batch_id or payload.interested_batch_id,
            demo_date=payload.demo_date,
            follow_up_date=payload.follow_up_date,
            enquiry_status=payload.status,
            notes=payload.notes,
            created_by_user_id=ctx.user.user_id,
        )
    except InvalidPhoneError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return EnquiryResponse(enquiry=_to_item(row))


@router.patch("/enquiries/{enquiry_id}", response_model=EnquiryResponse)
async def edit_enquiry(
    enquiry_id: UUID,
    payload: UpdateEnquiryRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> EnquiryResponse:
    """Update enquiry status, follow-up date, batch, or notes."""
    try:
        row = await update_enquiry(
            session,
            institute_id=ctx.institute_id,
            enquiry_id=enquiry_id,
            student_name=payload.student_name,
            parent_phone=payload.parent_phone,
            class_level=payload.class_level,
            interested_batch_id=payload.target_batch_id or payload.interested_batch_id,
            clear_interested_batch=payload.clear_interested_batch,
            demo_date=payload.demo_date,
            clear_demo_date=payload.clear_demo_date,
            follow_up_date=payload.follow_up_date,
            clear_follow_up_date=payload.clear_follow_up_date,
            enquiry_status=payload.status,
            notes=payload.notes,
        )
    except InvalidPhoneError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return EnquiryResponse(enquiry=_to_item(row))


@router.delete("/enquiries/{enquiry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_enquiry(
    enquiry_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete an enquiry."""
    try:
        await delete_enquiry(session, institute_id=ctx.institute_id, enquiry_id=enquiry_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
