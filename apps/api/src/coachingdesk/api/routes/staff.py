"""Staff & teacher management endpoints."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.core.supabase_admin import provision_supabase_auth_user
from coachingdesk.db.operations_repo import (
    ConflictError,
    InvalidPhoneError,
    NotFoundError,
    ValidationError,
    create_staff_invite,
    delete_staff_member,
    format_proper_name,
    get_public_invite_context,
    list_institute_staff,
    update_staff_member,
)

router = APIRouter(prefix="/v1", tags=["staff"])
public_invites_router = APIRouter(prefix="/v1/public/invites", tags=["public-invites"])

StaffInviteRole = Literal["admin", "faculty", "counselor", "front_desk"]


class StaffMemberItem(BaseModel):
    id: UUID
    user_id: UUID | None = None
    full_name: str
    email: str
    phone_e164: str
    role: str
    status: str
    assigned_batch_ids: list[UUID] = Field(default_factory=list)
    login_pin: str = ""
    auth_ready: bool = False


class StaffListResponse(BaseModel):
    staff: list[StaffMemberItem]


class CreateStaffInviteRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    phone: str = Field(default="", max_length=24)
    temporary_password: str = Field(default="", max_length=72)
    role: StaffInviteRole = "faculty"
    assigned_batch_ids: list[UUID] = Field(default_factory=list)

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Teacher/Staff name kam se kam 2 letters ka hona chahiye")
        return cleaned

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Valid email address enter karein")
        return cleaned


class UpdateStaffMemberRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=24)
    role: StaffInviteRole | None = None
    assigned_batch_ids: list[UUID] | None = None

    @field_validator("full_name")
    @classmethod
    def clean_optional_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Teacher/Staff name kam se kam 2 letters ka hona chahiye")
        return cleaned


class CreateStaffInviteResponse(BaseModel):
    member: StaffMemberItem


class PublicInviteContextResponse(BaseModel):
    institute_id: UUID
    institute_name: str
    invited_email: str = ""
    full_name: str = ""
    role: str = "faculty"
    status: str = "open"


def _to_staff_item(record) -> StaffMemberItem:  # noqa: ANN001
    return StaffMemberItem(
        id=record.id,
        user_id=record.user_id,
        full_name=record.full_name,
        email=record.email,
        phone_e164=record.phone_e164,
        role=record.role,
        status=record.status,
        assigned_batch_ids=record.assigned_batch_ids,
        login_pin=getattr(record, "login_pin", "") or "",
        auth_ready=bool(getattr(record, "auth_ready", False)),
    )


@public_invites_router.get("/context", response_model=PublicInviteContextResponse)
async def fetch_public_invite_context(
    institute_id: Annotated[UUID, Query(alias="instituteId")],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    email: str = "",
) -> PublicInviteContextResponse:
    """Return institute details for an invited teacher's direct signup link."""
    try:
        record = await get_public_invite_context(
            session,
            institute_id=institute_id,
            email=email,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return PublicInviteContextResponse(
        institute_id=record.institute_id,
        institute_name=record.institute_name,
        invited_email=record.invited_email,
        full_name=record.full_name,
        role=record.role,
        status=record.status,
    )


@router.get("/staff", response_model=StaffListResponse)
async def get_staff(
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty", "counselor", "front_desk")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StaffListResponse:
    """List active staff members and pending invites for the current institute."""
    records = await list_institute_staff(session, ctx.institute_id)
    return StaffListResponse(staff=[_to_staff_item(r) for r in records])


@router.post(
    "/staff",
    response_model=CreateStaffInviteResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_staff_invite(
    payload: CreateStaffInviteRequest,
    request: Request,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateStaffInviteResponse:
    """Invite/register a teacher and provision a confirmed Supabase Auth user when configured."""
    settings = request.app.state.settings
    service_key = (
        settings.supabase_service_role_key.get_secret_value()
        if settings.supabase_service_role_key is not None
        else None
    )
    auth_user_id: UUID | None = None
    if payload.temporary_password.strip() and service_key:
        auth_user_id = await provision_supabase_auth_user(
            supabase_url=settings.normalized_supabase_url,
            service_role_key=service_key,
            email=payload.email,
            password=payload.temporary_password.strip(),
            full_name=format_proper_name(payload.full_name) or payload.full_name,
        )

    try:
        record = await create_staff_invite(
            session,
            institute_id=ctx.institute_id,
            invited_by_user_id=ctx.user.user_id,
            full_name=payload.full_name,
            email=payload.email,
            phone_raw=payload.phone,
            role=payload.role,
            batch_ids=payload.assigned_batch_ids,
            auth_user_id=auth_user_id,
        )
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return CreateStaffInviteResponse(member=_to_staff_item(record))


@router.patch("/staff/{staff_id}", response_model=CreateStaffInviteResponse)
async def edit_staff_member(
    staff_id: UUID,
    payload: UpdateStaffMemberRequest,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateStaffInviteResponse:
    """Update a staff member's name, role, phone, or assigned batches."""
    try:
        record = await update_staff_member(
            session,
            institute_id=ctx.institute_id,
            staff_id=staff_id,
            full_name=payload.full_name,
            phone_raw=payload.phone if "phone" in payload.model_fields_set else None,
            role=payload.role,
            batch_ids=(
                payload.assigned_batch_ids
                if "assigned_batch_ids" in payload.model_fields_set
                else None
            ),
        )
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return CreateStaffInviteResponse(member=_to_staff_item(record))


@router.delete("/staff/{staff_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_staff_member(
    staff_id: UUID,
    ctx: Annotated[InstituteContext, Depends(require_roles("owner", "admin"))],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Remove a non-owner staff member or cancel a pending invite."""
    try:
        await delete_staff_member(
            session,
            institute_id=ctx.institute_id,
            staff_id=staff_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
