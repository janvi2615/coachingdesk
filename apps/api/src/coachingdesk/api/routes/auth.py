"""Authentication routes for Student / Parent Mobile + 4-digit PIN login."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.errors import ApiCodeError
from coachingdesk.core.security import create_staff_access_token, create_student_access_token
from coachingdesk.db.operations_repo import (
    InvalidCredentialsError,
    InvalidPhoneError,
    authenticate_staff_by_pin,
    authenticate_student_by_pin,
    normalize_phone_e164,
)
from coachingdesk.db.session import set_rls_context
from coachingdesk.db.subscriptions_repo import (
    get_or_create_institute_subscription,
    is_staff_portal_blocked,
    is_student_portal_blocked,
)

router = APIRouter(prefix="/v1/auth", tags=["auth"])


class StudentPinLoginRequest(BaseModel):
    phone: str = Field(min_length=8, max_length=24)
    pin: str = Field(min_length=4, max_length=8)


class StudentSessionInfo(BaseModel):
    id: UUID
    institute_id: UUID | None = None
    full_name: str
    phone_e164: str


class StudentPinLoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    student: StudentSessionInfo


@router.post("/student-login", response_model=StudentPinLoginResponse)
async def student_pin_login(
    payload: StudentPinLoginRequest,
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StudentPinLoginResponse:
    """Authenticate a student/parent using registered mobile number and 4-digit PIN."""
    try:
        phone_e164 = normalize_phone_e164(payload.phone)
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    # Bind app.user_phone so PostgreSQL RLS allows reading only matching student rows.
    await set_rls_context(
        session,
        user_id=UUID(int=0),
        user_phone=phone_e164,
    )

    try:
        student = await authenticate_student_by_pin(
            session,
            phone_raw=phone_e164,
            pin=payload.pin,
        )
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    if student.institute_id is not None:
        snap = await get_or_create_institute_subscription(session, student.institute_id)
        blocked = snap.is_blocked
    else:
        blocked = await is_student_portal_blocked(
            session,
            user_id=student.user_id or student.id,
            user_phone=student.phone_e164,
        )
    if blocked:
        raise ApiCodeError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INSTITUTE_SUBSCRIPTION_EXPIRED",
            message="Coaching Subscription Expired — Please contact your coaching administrator to renew access.",
        )

    settings = request.app.state.settings
    access_token = create_student_access_token(
        student_id=student.id,
        phone_e164=student.phone_e164,
        settings=settings,
        institute_id=student.institute_id,
    )
    return StudentPinLoginResponse(
        access_token=access_token,
        student=StudentSessionInfo(
            id=student.id,
            institute_id=student.institute_id,
            full_name=student.full_name,
            phone_e164=student.phone_e164,
        ),
    )


class StaffPinSessionInfo(BaseModel):
    user_id: UUID
    full_name: str
    email: str
    phone_e164: str


class StaffPinLoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    staff: StaffPinSessionInfo


@router.post("/staff-pin-login", response_model=StaffPinLoginResponse)
async def staff_pin_login(
    payload: StudentPinLoginRequest,
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StaffPinLoginResponse:
    """Authenticate an invited/active teacher via registered mobile number and 4-digit PIN."""
    try:
        phone_e164 = normalize_phone_e164(payload.phone)
    except InvalidPhoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    await set_rls_context(
        session,
        user_id=UUID(int=0),
        user_phone=phone_e164,
    )

    try:
        staff = await authenticate_staff_by_pin(
            session,
            phone_raw=phone_e164,
            pin=payload.pin,
        )
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    if await is_staff_portal_blocked(session, user_id=staff.user_id):
        raise ApiCodeError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INSTITUTE_SUBSCRIPTION_EXPIRED",
            message="Coaching Subscription Expired — Please contact your coaching administrator to renew access.",
        )

    settings = request.app.state.settings
    access_token = create_staff_access_token(
        user_id=staff.user_id,
        email=staff.email,
        phone_e164=staff.phone_e164,
        full_name=staff.full_name,
        settings=settings,
    )
    return StaffPinLoginResponse(
        access_token=access_token,
        staff=StaffPinSessionInfo(
            user_id=staff.user_id,
            full_name=staff.full_name,
            email=staff.email,
            phone_e164=staff.phone_e164,
        ),
    )
