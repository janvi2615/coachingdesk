"""Coaching notice board endpoints for Owner, Admin, and Faculty."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import (
    NotFoundError,
    create_notice,
    delete_notice,
    list_institute_notices,
)
from coachingdesk.services.push_notifications import schedule_push_to_role

router = APIRouter(prefix="/v1", tags=["notices"])

NoticePriority = Literal["general", "exam", "holiday", "extra_class"]


class NoticeItem(BaseModel):
    id: UUID
    institute_id: UUID
    batch_id: UUID | None = None
    batch_name: str = "All Batches"
    title: str
    message: str
    priority: NoticePriority = "general"
    is_active: bool = True
    created_by_name: str = ""
    created_at: datetime


class NoticesListResponse(BaseModel):
    notices: list[NoticeItem]


class CreateNoticeRequest(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    message: str = Field(min_length=2, max_length=2000)
    batch_id: UUID | None = None
    priority: NoticePriority = "general"

    @field_validator("title", "message")
    @classmethod
    def clean_text(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Must be at least 2 characters long")
        return cleaned


class CreateNoticeResponse(BaseModel):
    notice: NoticeItem


def _to_notice_item(record) -> NoticeItem:  # noqa: ANN001
    return NoticeItem(
        id=record.id,
        institute_id=record.institute_id,
        batch_id=record.batch_id,
        batch_name=record.batch_name,
        title=record.title,
        message=record.message,
        priority=record.priority,
        is_active=record.is_active,
        created_by_name=record.created_by_name,
        created_at=record.created_at,
    )


@router.get("/notices", response_model=NoticesListResponse)
async def get_notices(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> NoticesListResponse:
    """List active notices for the selected institute."""
    teacher_uid = ctx.teacher_filter_user_id
    if teacher_uid is not None:
        records = await list_institute_notices(
            session,
            institute_id=ctx.institute_id,
            teacher_user_id=teacher_uid,
        )
    else:
        records = await list_institute_notices(session, institute_id=ctx.institute_id)
    return NoticesListResponse(notices=[_to_notice_item(r) for r in records])


@router.post(
    "/notices",
    response_model=CreateNoticeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def post_notice(
    payload: CreateNoticeRequest,
    request: Request,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateNoticeResponse:
    """Publish a notice to all batches or a specific batch in this institute."""
    creator_name = ctx.user.email or ctx.user.phone or ctx.role.title()
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await create_notice(
            session,
            institute_id=ctx.institute_id,
            batch_id=payload.batch_id,
            created_by_user_id=ctx.user.user_id,
            created_by_name=creator_name,
            title=payload.title,
            message=payload.message,
            priority=payload.priority,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    try:
        schedule_push_to_role(
            request,
            institute_id=ctx.institute_id,
            roles=("student", "teacher"),
            title=f"New Notice: {record.title}",
            body=record.message[:140],
            url="/notices",
        )
    except Exception:  # noqa: BLE001
        pass

    return CreateNoticeResponse(notice=_to_notice_item(record))


@router.delete("/notices/{notice_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_notice(
    notice_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    """Deactivate a notice belonging to this institute."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        await delete_notice(
            session,
            institute_id=ctx.institute_id,
            notice_id=notice_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
