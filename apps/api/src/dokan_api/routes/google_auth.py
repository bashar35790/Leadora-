"""Google OAuth 2.0 routes: /api/v1/auth/google/*."""
from __future__ import annotations

import secrets
from urllib.parse import quote, urlencode, urlparse

import httpx
from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, HttpUrl
from sqlalchemy import select
from sqlalchemy.orm import Session

from leadgen.config import EnvSettings, get_settings
from leadgen.db import User, new_uuid
from leadgen.models import Role

from ..deps import get_db
from ..errors import AppError
from ..security import set_auth_cookie, sign_auth_token

router = APIRouter(prefix="/api/v1/auth/google", tags=["google-auth"])

OAUTH_STATE_COOKIE = "google_oauth_state"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo"


class GoogleAuthExchangeRequest(BaseModel):
    code: str
    redirectUri: HttpUrl
    state: str | None = None


def _resolve_frontend_origin(request: Request, settings: EnvSettings) -> str:
    if settings.frontend_url:
        return settings.frontend_url.rstrip("/")
    allowed = [o.strip() for o in settings.allowed_origins.split(",") if o.strip()]
    origin = (request.headers.get("origin") or "").strip()
    if origin and origin in allowed:
        return origin
    web_origin = next((o for o in allowed if f":{settings.api_port}" not in o), None)
    return web_origin or (allowed[0] if allowed else "http://localhost:3000")


def _resolve_redirect_uri(request: Request, settings: EnvSettings, requested: str | None) -> str:
    default_uri = f"{_resolve_frontend_origin(request, settings)}/auth/google/callback"
    if not requested:
        return default_uri
    parsed = urlparse(requested)
    allowed = {o.strip() for o in settings.allowed_origins.split(",") if o.strip()}
    if settings.frontend_url:
        allowed.add(settings.frontend_url.rstrip("/"))
    req_origin = f"{parsed.scheme}://{parsed.netloc}"
    if req_origin in allowed and parsed.path == "/auth/google/callback":
        return f"{req_origin}{parsed.path}"
    raise AppError("Invalid Google OAuth redirect URI", 400, "INVALID_REDIRECT_URI")


def _ensure_oauth_configured(settings: EnvSettings) -> tuple[str, str]:
    if not settings.google_client_id or not settings.google_client_secret:
        raise AppError("Google OAuth is not configured on this server", 503, "GOOGLE_OAUTH_NOT_CONFIGURED")
    return settings.google_client_id, settings.google_client_secret


def _exchange_and_upsert(
    *, code: str, redirect_uri: str, db: Session, settings: EnvSettings
) -> User:
    client_id, client_secret = _ensure_oauth_configured(settings)
    with httpx.Client(timeout=15.0) as client:
        tok_resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if tok_resp.status_code >= 400:
            raise AppError("Failed to obtain access token from Google", 502, "GOOGLE_TOKEN_EXCHANGE_FAILED")
        access_token = (tok_resp.json() or {}).get("access_token")
        if not access_token:
            raise AppError("Failed to obtain access token from Google", 502, "GOOGLE_TOKEN_EXCHANGE_FAILED")

        info_resp = client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if info_resp.status_code >= 400:
            raise AppError("Failed to fetch Google user info", 502, "GOOGLE_USERINFO_FAILED")
        info = info_resp.json() or {}

    if not info.get("email_verified"):
        raise AppError("Email not verified with Google", 400, "EMAIL_NOT_VERIFIED")

    email = str(info["email"]).strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            id=new_uuid(),
            email=email,
            name=(info.get("name") or email.split("@")[0]).strip(),
            passwordHash="",
            role=Role.MEMBER,
        )
        db.add(user)
        db.commit()
    return user


@router.get("/init")
def google_login_init(
    request: Request,
    response: Response,
    redirectUri: str | None = None,
    settings: EnvSettings = Depends(get_settings),
):
    client_id, _ = _ensure_oauth_configured(settings)
    redirect_uri = _resolve_redirect_uri(request, settings, redirectUri)
    state = secrets.token_hex(32)
    params = urlencode({
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email",
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    })
    auth_url = f"{GOOGLE_AUTH_URL}?{params}"
    response.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        samesite="lax",
        secure=(settings.node_env == "production"),
        path="/",
        domain="localhost" if settings.node_env == "development" else None,
        max_age=600,
    )
    return {"success": True, "data": {"authUrl": auth_url, "state": state}}


@router.get("/callback")
def google_login_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    frontend = _resolve_frontend_origin(request, settings)
    try:
        cookie_state = request.cookies.get(OAUTH_STATE_COOKIE)
        if not cookie_state or not state or cookie_state != state:
            raise AppError("Invalid OAuth state", 400, "INVALID_OAUTH_STATE")
        if not code:
            raise AppError("Authorization code not provided", 400, "MISSING_AUTH_CODE")
        redirect_uri = f"{frontend}/auth/google/callback"
        user = _exchange_and_upsert(code=code, redirect_uri=redirect_uri, db=db, settings=settings)
        role = user.role if isinstance(user.role, Role) else Role(user.role)
        token = sign_auth_token(
            user_id=user.id, email=user.email, name=user.name, role=role, settings=settings
        )
        resp = RedirectResponse(url=f"{frontend}/dashboard", status_code=302)
        resp.delete_cookie(OAUTH_STATE_COOKIE, path="/")
        set_auth_cookie(resp, token, settings)
        return resp
    except AppError as exc:
        return RedirectResponse(url=f"{frontend}/login?error={quote(exc.message)}", status_code=302)


@router.post("/exchange")
def google_auth_exchange(
    body: GoogleAuthExchangeRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    validated_uri = _resolve_redirect_uri(request, settings, str(body.redirectUri))
    cookie_state = request.cookies.get(OAUTH_STATE_COOKIE)
    if cookie_state and body.state and cookie_state != body.state:
        raise AppError("Invalid OAuth state", 400, "INVALID_OAUTH_STATE")
    response.delete_cookie(OAUTH_STATE_COOKIE, path="/")

    user = _exchange_and_upsert(code=body.code, redirect_uri=validated_uri, db=db, settings=settings)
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
