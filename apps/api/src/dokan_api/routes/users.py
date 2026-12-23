"""Admin-only user management routes: /api/v1/users."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from leadgen.db import User, hash_password, new_uuid
from leadgen.models import Role

from ..audit import record_audit_log
from ..deps import CurrentUser, get_db, require_admin
from ..errors import AppError
from ..serializers import serialize_user
from ..validation import EmailAddress

router = APIRouter(prefix="/api/v1/users", tags=["users"])


class CreateUserRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailAddress
    password: str = Field(min_length=8, max_length=100)
    role: Role = Role.MEMBER


@router.get("")
def list_users(
    _admin: CurrentUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    users = list(db.scalars(select(User).order_by(User.createdAt.asc())).all())
    return {"success": True, "data": {"users": [serialize_user(u) for u in users]}}


@router.post("", status_code=201)
def create_user(
    body: CreateUserRequest,
    request: Request,
    admin: CurrentUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = User(
        id=new_uuid(),
        name=body.name.strip(),
        email=body.email.strip().lower(),
        passwordHash=hash_password(body.password),
        role=body.role,
    )
    try:
        db.add(user)
        db.flush()
        record_audit_log(
            db,
            request=request,
            user_id=admin.id,
            action="USER_CREATED",
            entity_type="USER",
            entity_ids=[user.id],
            metadata={"role": body.role.value},
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError("A user with this email already exists", 409, "EMAIL_ALREADY_EXISTS") from exc

    return {"success": True, "data": {"user": serialize_user(user)}}
