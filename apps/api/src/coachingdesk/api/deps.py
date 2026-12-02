"""FastAPI dependencies for authentication, database sessions, and institute scoping."""

from collections.abc import AsyncIterator, Callable, Coroutine
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.core.errors import ApiCodeError
from coachingdesk.core.security import AuthenticatedUser, verify_supabase_jwt
from coachingdesk.db.repositories import get_active_membership
from coachingdesk.db.session import DatabaseManager, set_rls_context
from coachingdesk.db.subscriptions_repo import get_or_create_institute_subscription

RoleName = Literal["owner", "admin", "faculty", "counselor", "front_desk"]
ALLOWED_ROLES: frozenset[str] = frozenset({"owner", "admin", "faculty", "counselor", "front_desk"})

_bearer_scheme = HTTPBearer(auto_error=False)


class InstituteContext(BaseModel):
    """Verified user and institute membership for a tenant-scoped request."""

    user: AuthenticatedUser
    institute_id: UUID
    institute_name: str
    institute_slug: str
    role: RoleName
    teacher_mode: bool = False

    @property
    def teacher_filter_user_id(self) -> UUID | None:
        """Return the active user's ID when strict teacher batch isolation applies."""
        if self.role == "faculty" or self.teacher_mode:
            return self.user.user_id
        return None


def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
) -> AuthenticatedUser:
    """Validate the Bearer JWT and return the authenticated user."""
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials.strip()
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authentication token",
        )

    settings = request.app.state.settings
    jwk_client = getattr(request.app.state, "jwk_client", None)
    return verify_supabase_jwt(credentials.credentials.strip(), settings, jwk_client=jwk_client)


async def get_db_session(request: Request) -> AsyncIterator[AsyncSession]:
    """Yield a transactional async database session."""
    db_manager: DatabaseManager | None = getattr(request.app.state, "db", None)
    if db_manager is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured",
        )

    async with db_manager.session_factory() as session:
        async with session.begin():
            yield session


async def get_user_db_session(
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AsyncSession:
    """Bind the authenticated user's ID, institute/student IDs, email, and phone for RLS."""
    await set_rls_context(
        session,
        user_id=current_user.user_id,
        institute_id=current_user.institute_id,
        student_id=current_user.student_id,
        user_email=current_user.email,
        user_phone=current_user.phone,
    )
    return session


async def get_institute_context(
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_institute_id: Annotated[str | None, Header(alias="X-Institute-Id")] = None,
    x_teacher_mode: Annotated[str | None, Header(alias="X-Teacher-Mode")] = None,
) -> InstituteContext:
    """Verify the X-Institute-Id header, confirm active membership, and set RLS context."""
    if current_user.role == "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student accounts cannot access institute staff endpoints",
        )
    if not x_institute_id or not x_institute_id.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing X-Institute-Id header",
        )

    try:
        institute_uuid = UUID(x_institute_id.strip())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid X-Institute-Id header",
        ) from exc

    await set_rls_context(session, user_id=current_user.user_id)
    membership = await get_active_membership(
        session,
        user_id=current_user.user_id,
        institute_id=institute_uuid,
    )
    if membership is None or membership.role not in ALLOWED_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this institute",
        )

    await set_rls_context(
        session,
        user_id=current_user.user_id,
        institute_id=institute_uuid,
        user_email=current_user.email,
        user_phone=current_user.phone,
    )
    requested_teacher_mode = (x_teacher_mode or "").strip().lower() == "true"
    effective_teacher_mode = membership.role == "faculty" or (
        membership.role in ("owner", "admin") and requested_teacher_mode
    )

    return InstituteContext(
        user=current_user,
        institute_id=membership.institute_id,
        institute_name=membership.institute_name,
        institute_slug=membership.institute_slug,
        role=membership.role,  # type: ignore[arg-type]
        teacher_mode=effective_teacher_mode,
    )


def require_roles(
    *allowed_roles: RoleName,
    allow_expired_subscription: bool = False,
) -> Callable[..., Coroutine[Any, Any, InstituteContext]]:
    """Return a dependency that restricts an endpoint to specific institute roles."""
    allowed_set = frozenset(allowed_roles)

    async def _guard(
        ctx: Annotated[InstituteContext, Depends(get_institute_context)],
        session: Annotated[AsyncSession, Depends(get_db_session)],
    ) -> InstituteContext:
        if ctx.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission for this action",
            )
        if not allow_expired_subscription:
            snap = await get_or_create_institute_subscription(session, ctx.institute_id)
            if snap.is_blocked:
                raise ApiCodeError(
                    status_code=status.HTTP_403_FORBIDDEN,
                    code="INSTITUTE_SUBSCRIPTION_EXPIRED",
                    message="Your institute's subscription has expired. Please contact your coaching owner.",
                )
        return ctx

    return _guard
