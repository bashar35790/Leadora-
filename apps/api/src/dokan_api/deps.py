"""FastAPI dependencies for database sessions, authentication, and RBAC."""
from __future__ import annotations

from collections.abc import Generator
from dataclasses import dataclass

from fastapi import Depends, Request, Response
from sqlalchemy.orm import Session

from leadgen.config import EnvSettings, get_settings
from leadgen.db import User, create_db_engine, create_session_factory
from leadgen.models import Role

from .errors import AppError
from .security import AUTH_COOKIE_NAME, clear_auth_cookie, verify_auth_token

_engine = None
_session_factory = None


def get_session_factory():
    global _engine, _session_factory
    if _session_factory is None:
        settings = get_settings()
        _engine = create_db_engine(settings.database_url)
        _session_factory = create_session_factory(_engine)
    return _session_factory


def get_db() -> Generator[Session, None, None]:
    factory = get_session_factory()
    session = factory()
    try:
        yield session
    finally:
        session.close()


@dataclass
class CurrentUser:
    id: str
    email: str
    name: str
    role: Role


def get_current_user(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
) -> CurrentUser:
    token = request.cookies.get(AUTH_COOKIE_NAME)
    if not token:
        raise AppError("Authentication required", 401, "UNAUTHORIZED")

    claims = verify_auth_token(token, settings)
    if claims is None:
        clear_auth_cookie(response, settings)
        raise AppError("Invalid or expired session", 401, "UNAUTHORIZED")

    user = db.get(User, claims["id"])
    if user is None:
        clear_auth_cookie(response, settings)
        raise AppError(
            "Your session is no longer valid. Please sign in again.",
            401,
            "UNAUTHORIZED",
        )

    return CurrentUser(
        id=user.id,
        email=user.email,
        name=user.name,
        role=user.role if isinstance(user.role, Role) else Role(user.role),
    )


def require_admin(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if user.role != Role.ADMIN:
        raise AppError("Insufficient permissions", 403, "FORBIDDEN")
    return user


def require_member_or_admin(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if user.role not in (Role.MEMBER, Role.ADMIN):
        raise AppError("Insufficient permissions", 403, "FORBIDDEN")
    return user
