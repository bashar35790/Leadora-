"""FastAPI application factory for DokanMela Lead Finder API."""
from __future__ import annotations

import time
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from leadgen.config import EnvSettings, get_settings

from .errors import AppError
from .routes.analytics import router as analytics_router
from .routes.auth import router as auth_router
from .routes.discovery import router as discovery_router
from .routes.exports import router as exports_router
from .routes.google_auth import router as google_auth_router
from .routes.leads import router as leads_router
from .routes.settings import router as settings_router
from .routes.users import router as users_router
from .security import validate_csrf

_START_TIME = time.monotonic()


def create_app(settings: EnvSettings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    app = FastAPI(title="DokanMela Lead Finder API", version="0.2.0")

    allowed_origins = [o.strip() for o in cfg.allowed_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins or ["http://localhost:3000"],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "Origin", "Accept"],
    )

    @app.middleware("http")
    async def security_and_csrf_middleware(request: Request, call_next):
        try:
            validate_csrf(request, cfg)
        except AppError as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "success": False,
                    "error": {"message": exc.message, "code": exc.code, "details": exc.details},
                },
            )
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    @app.exception_handler(AppError)
    async def app_error_handler(_request: Request, exc: AppError):
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "success": False,
                "error": {"message": exc.message, "code": exc.code, "details": exc.details},
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError):
        field_errors: dict[str, list[str]] = {}
        for err in exc.errors():
            loc = ".".join(str(part) for part in err.get("loc", []) if part != "body") or "body"
            field_errors.setdefault(loc, []).append(err.get("msg", "Invalid value"))
        return JSONResponse(
            status_code=400,
            content={
                "success": False,
                "error": {
                    "message": "Validation failed",
                    "code": "VALIDATION_ERROR",
                    "details": field_errors,
                },
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_error_handler(_request: Request, exc: Exception):
        is_prod = cfg.node_env == "production"
        return JSONResponse(
            status_code=500,
            content={
                "success": False,
                "error": {
                    "message": "Internal Server Error" if is_prod else str(exc),
                    "code": "INTERNAL_SERVER_ERROR",
                },
            },
        )

    # Note: exports_router must be registered before leads_router so /leads/export/*
    # matches before /leads/{lead_id}
    app.include_router(auth_router)
    app.include_router(google_auth_router)
    app.include_router(users_router)
    app.include_router(exports_router)
    app.include_router(leads_router)
    app.include_router(discovery_router)
    app.include_router(analytics_router)
    app.include_router(settings_router)

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "service": "dokanmela-api",
            "uptime": round(time.monotonic() - _START_TIME, 2),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "environment": cfg.node_env,
        }

    @app.get("/api/v1")
    def api_v1_ping():
        return {
            "status": "ok",
            "version": "v1",
            "service": "DokanMela Lead Finder API",
        }

    return app


app = create_app()
