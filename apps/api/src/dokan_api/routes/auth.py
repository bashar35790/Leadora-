"""Authentication routes: /api/v1/auth/*."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from leadgen.config import EnvSettings, get_settings
from leadgen.db import User, hash_password, new_uuid, verify_password
from leadgen.models import Role

from ..deps import CurrentUser, get_current_user, get_db
from ..errors import AppError
from ..validation import EmailAddress
from ..security import (
    clear_auth_cookie,
    login_rate_limiter,
    set_auth_cookie,
    sign_auth_token,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class LoginRequest(BaseModel):
    email: EmailAddress
    password: str = Field(min_length=6)


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailAddress
    password: str = Field(min_length=8, max_length=100)


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    login_rate_limiter.check_allowed(request, settings)
    email = body.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(body.password, user.passwordHash):
        login_rate_limiter.record_failure(request, settings)
        raise AppError("Invalid email or password", 401, "INVALID_CREDENTIALS")

    login_rate_limiter.reset(request, settings)
    role = user.role if isinstance(user.role, Role) else Role(user.role)
    token = sign_auth_token(
        user_id=user.id, email=user.email, name=user.name, role=role, settings=settings
    )
    set_auth_cookie(response, token, settings)
    return {
        "success": True,
        "data": {
            "user": {"id": user.id, "email": user.email, "name": user.name, "role": role.value}
        },
    }


@router.post("/register", status_code=201)
def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    login_rate_limiter.check_allowed(request, settings)
    email = body.email.strip().lower()
    user = User(
        id=new_uuid(),
        name=body.name.strip(),
        email=email,
        passwordHash=hash_password(body.password),
        role=Role.MEMBER,
    )
    try:
        db.add(user)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            "An account with this email already exists", 409, "EMAIL_ALREADY_EXISTS"
        ) from exc

    token = sign_auth_token(
        user_id=user.id, email=user.email, name=user.name, role=Role.MEMBER, settings=settings
    )
    set_auth_cookie(response, token, settings)
    return {
        "success": True,
        "data": {
            "user": {
                "id": user.id,
                "email": user.email,
                "name": user.name,
                "role": Role.MEMBER.value,
            }
        },
    }


@router.post("/logout")
def logout(response: Response, settings: EnvSettings = Depends(get_settings)):
    clear_auth_cookie(response, settings)
    return {"success": True, "data": {"message": "Logged out successfully"}}


@router.get("/me")
def me(user: CurrentUser = Depends(get_current_user)):
    return {
        "success": True,
        "data": {
            "user": {
                "id": user.id,
                "email": user.email,
                "name": user.name,
                "role": user.role.value,
            }
        },
    }
