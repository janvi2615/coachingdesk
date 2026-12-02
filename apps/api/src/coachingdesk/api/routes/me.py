"""Current-user endpoint returning profile info and active institute memberships."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import RoleName, get_current_user, get_user_db_session
from coachingdesk.core.security import AuthenticatedUser
from coachingdesk.db.operations_repo import accept_pending_staff_invites
from coachingdesk.db.repositories import list_user_memberships

router = APIRouter(prefix="/v1", tags=["me"])


class UserProfile(BaseModel):
    """Authenticated user identity."""

    id: UUID
    email: str | None = None


class InstituteMembershipItem(BaseModel):
    """Single coaching institute membership for the current user."""

    institute_id: UUID
    institute_name: str
    institute_slug: str
    role: RoleName


class MeResponse(BaseModel):
    """Response payload for GET /v1/me."""

    user: UserProfile
    memberships: list[InstituteMembershipItem]
    is_super_admin: bool = False


@router.get("/me", response_model=MeResponse)
async def read_me(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_user_db_session)],
) -> MeResponse:
    """Return the signed-in user and their active institute memberships."""
    if current_user.role == "student":
        return MeResponse(
            user=UserProfile(id=current_user.user_id, email=current_user.email),
            memberships=[],
            is_super_admin=False,
        )
    settings = request.app.state.settings
    user_email = (current_user.email or "").strip().lower()
    is_super_admin = bool(user_email and user_email in settings.super_admin_email_set)
    await accept_pending_staff_invites(
        session,
        user_id=current_user.user_id,
        email=current_user.email,
        user_full_name=current_user.full_name,
    )
    records = await list_user_memberships(session, current_user.user_id)
    return MeResponse(
        user=UserProfile(id=current_user.user_id, email=current_user.email),
        memberships=[
            InstituteMembershipItem(
                institute_id=record.institute_id,
                institute_name=record.institute_name,
                institute_slug=record.institute_slug,
                role=record.role,  # type: ignore[arg-type]
            )
            for record in records
        ],
        is_super_admin=is_super_admin,
    )
