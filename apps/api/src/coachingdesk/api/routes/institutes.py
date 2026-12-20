"""Institute onboarding endpoints."""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_current_user, get_user_db_session
from coachingdesk.api.routes.me import InstituteMembershipItem
from coachingdesk.core.security import AuthenticatedUser
from coachingdesk.db.repositories import (
    DuplicateInstituteSlugError,
    create_institute_with_owner,
    list_user_memberships,
)

router = APIRouter(prefix="/v1", tags=["institutes"])

_SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return cleaned[:80].strip("-")


class CreateInstituteRequest(BaseModel):
    """Payload for creating a new coaching institute."""

    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=80)
    confirm_new_institute: bool = False

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        trimmed = " ".join(value.split())
        if len(trimmed) < 2:
            raise ValueError("Institute name must be at least 2 characters")
        return trimmed

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip().lower()
        if not trimmed:
            return None
        if len(trimmed) < 2 or not _SLUG_PATTERN.match(trimmed):
            raise ValueError(
                "Slug must use lowercase letters, numbers, and hyphens only (min 2 chars)"
            )
        return trimmed


class CreateInstituteResponse(BaseModel):
    """Response returned when a new institute is created."""

    institute: InstituteMembershipItem


@router.post(
    "/institutes",
    response_model=CreateInstituteResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_institute(
    payload: CreateInstituteRequest,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_user_db_session)],
) -> CreateInstituteResponse:
    """Create a new coaching institute and make the signed-in user its owner."""
    if current_user.role == "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student accounts cannot create institutes",
        )
    existing_memberships = await list_user_memberships(session, current_user.user_id)
    if existing_memberships and not payload.confirm_new_institute:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already belong to an existing coaching institute. Confirm if you intentionally want to create another institute.",
        )
    resolved_slug = payload.slug or _slugify(payload.name)
    if len(resolved_slug) < 2 or not _SLUG_PATTERN.match(resolved_slug):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Please provide a valid institute name or URL slug",
        )

    try:
        record = await create_institute_with_owner(
            session,
            owner_user_id=current_user.user_id,
            name=payload.name,
            slug=resolved_slug,
            owner_email=current_user.email,
            owner_display_name=current_user.full_name,
        )
    except DuplicateInstituteSlugError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This institute URL slug is already taken. Try another one.",
        ) from exc

    return CreateInstituteResponse(
        institute=InstituteMembershipItem(
            institute_id=record.institute_id,
            institute_name=record.institute_name,
            institute_slug=record.institute_slug,
            role=record.role,  # type: ignore[arg-type]
        )
    )
