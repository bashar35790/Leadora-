"""HS256 JWT cookies, bcrypt password verification, CSRF guard, and Redis IP rate limiter."""
from __future__ import annotations

import re
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import jwt
from fastapi import Request, Response
from redis import Redis

from leadgen.config import EnvSettings, get_settings
from leadgen.models import Role

from .errors import AppError

AUTH_COOKIE_NAME = "dokanmela_token"
DEFAULT_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def duration_to_seconds(value: str) -> int:
    m = re.match(r"^\s*(\d+)\s*(ms|s|m|h|d|w)?\s*$", value or "", re.IGNORECASE)
    if not m:
        return DEFAULT_TOKEN_TTL_SECONDS
    amount = int(m.group(1))
    unit = (m.group(2) or "ms").lower()
    mult = {
        "ms": 0.001,
        "s": 1,
        "m": 60,
        "h": 3600,
        "d": 86400,
        "w": 7 * 86400,
    }.get(unit, 0.001)
    return max(1, int(amount * mult))


def get_cookie_domain(settings: EnvSettings) -> str | None:
    return "localhost" if settings.node_env == "development" else None


def set_auth_cookie(response: Response, token: str, settings: EnvSettings | None = None) -> None:
    cfg = settings or get_settings()
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=(cfg.node_env == "production"),
        path="/",
        domain=get_cookie_domain(cfg),
        max_age=duration_to_seconds(cfg.jwt_expires_in),
    )


def clear_auth_cookie(response: Response, settings: EnvSettings | None = None) -> None:
    cfg = settings or get_settings()
    response.delete_cookie(
        key=AUTH_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=(cfg.node_env == "production"),
        path="/",
        domain=get_cookie_domain(cfg),
    )


def sign_auth_token(
    *,
    user_id: str,
    email: str,
    name: str,
    role: Role,
    settings: EnvSettings | None = None,
) -> str:
    cfg = settings or get_settings()
    now = datetime.now(timezone.utc)
    ttl = duration_to_seconds(cfg.jwt_expires_in)
    payload = {
        "sub": user_id,
        "email": email,
        "name": name,
        "role": role.value if isinstance(role, Role) else str(role),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl)).timestamp()),
    }
    return jwt.encode(payload, cfg.jwt_secret, algorithm="HS256")


def verify_auth_token(token: str, settings: EnvSettings | None = None) -> dict[str, Any] | None:
    cfg = settings or get_settings()
    try:
        decoded = jwt.decode(token, cfg.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None

    sub = decoded.get("sub")
    email = decoded.get("email")
    name = decoded.get("name")
    role = decoded.get("role")
    if (
        not isinstance(sub, str)
        or not isinstance(email, str)
        or not isinstance(name, str)
        or role not in (Role.ADMIN.value, Role.MEMBER.value)
    ):
        return None
    return {"id": sub, "email": email, "name": name, "role": Role(role)}


def _normalize_origin(value: str) -> str:
    try:
        parsed = urlparse(value.strip())
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
    except ValueError:
        pass
    return value.strip().rstrip("/").lower()


def validate_csrf(request: Request, settings: EnvSettings | None = None) -> None:
    """Enforce Origin/Referer allowlist and JSON Content-Type on mutating requests."""
    if request.method.upper() in _SAFE_METHODS:
        return

    cfg = settings or get_settings()
    origin = request.headers.get("origin")
    referer = request.headers.get("referer")
    source = origin or referer

    if source:
        allowed = {
            _normalize_origin(o)
            for o in cfg.allowed_origins.split(",")
            if o.strip()
        }
        host = request.headers.get("host", "")
        scheme = request.url.scheme or "http"
        req_origin = _normalize_origin(f"{scheme}://{host}") if host else ""
        src_origin = _normalize_origin(source)
        if src_origin != req_origin and src_origin not in allowed:
            raise AppError("Request origin is not allowed", 403, "CSRF_ORIGIN_REJECTED")

    cl = request.headers.get("content-length")
    te = request.headers.get("transfer-encoding")
    has_body = te is not None or (cl is not None and cl.isdigit() and int(cl) > 0)
    if has_body:
        ctype = request.headers.get("content-type", "")
        if not re.match(r"^application/json\b", ctype, re.IGNORECASE):
            raise AppError(
                "Content-Type must be application/json",
                403,
                "CSRF_CONTENT_TYPE_REJECTED",
            )


class LoginRateLimiter:
    """IP-based rate limiter (5 failed attempts / 15 min) backed by Redis with fail-open memory fallback."""

    def __init__(self, max_attempts: int = 5, window_seconds: int = 15 * 60) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._memory: dict[str, list[float]] = defaultdict(list)
        self._redis: Redis | None = None
        self._redis_url: str | None = None
        self._redis_checked = False

    def _get_redis(self, settings: EnvSettings | None = None) -> Redis | None:
        cfg = settings or get_settings()
        url = cfg.redis_url
        if self._redis_checked and self._redis_url == url:
            return self._redis
        self._redis_checked = True
        self._redis_url = url
        self._redis = None
        if not url:
            return None
        try:
            client = Redis.from_url(url, decode_responses=True, socket_connect_timeout=1.0, socket_timeout=1.0)
            client.ping()
            self._redis = client
        except Exception:
            self._redis = None
        return self._redis

    @staticmethod
    def _client_ip(request: Request) -> str:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
        return request.client.host if request.client else "unknown"

    def check_allowed(self, request: Request, settings: EnvSettings | None = None) -> None:
        ip = self._client_ip(request)
        r = self._get_redis(settings)
        if r is not None:
            try:
                raw = r.get(f"ratelimit:login:{ip}")
                if raw is not None and int(raw) >= self.max_attempts:
                    raise AppError(
                        "Too many failed login attempts. Please try again later.",
                        429,
                        "RATE_LIMIT_EXCEEDED",
                    )
                return
            except AppError:
                raise
            except Exception:
                pass

        now = time.monotonic()
        recent = [t for t in self._memory[ip] if now - t < self.window_seconds]
        self._memory[ip] = recent
        if len(recent) >= self.max_attempts:
            raise AppError(
                "Too many failed login attempts. Please try again later.",
                429,
                "RATE_LIMIT_EXCEEDED",
            )

    def record_failure(self, request: Request, settings: EnvSettings | None = None) -> None:
        ip = self._client_ip(request)
        r = self._get_redis(settings)
        if r is not None:
            try:
                key = f"ratelimit:login:{ip}"
                count = int(r.incr(key))
                if count == 1:
                    r.expire(key, self.window_seconds)
                return
            except Exception:
                pass

        now = time.monotonic()
        recent = [t for t in self._memory[ip] if now - t < self.window_seconds]
        recent.append(now)
        self._memory[ip] = recent

    def reset(self, request: Request, settings: EnvSettings | None = None) -> None:
        ip = self._client_ip(request)
        self._memory.pop(ip, None)
        r = self._get_redis(settings)
        if r is not None:
            try:
                r.delete(f"ratelimit:login:{ip}")
            except Exception:
                pass


login_rate_limiter = LoginRateLimiter()
