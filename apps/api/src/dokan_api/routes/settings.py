"""Settings, health status, and Google Sheets test routes: /api/v1/settings/*."""
from __future__ import annotations

import socket
import time
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from leadgen.adapters.sheets import (
    GoogleSheetsClient,
    GoogleSheetsConfigurationError,
    SheetsExportService,
)
from leadgen.config import EnvSettings, get_settings
from leadgen.db import AppSetting

from ..deps import CurrentUser, get_current_user, get_db, require_admin
from ..errors import AppError

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])

OUTREACH_LANGUAGE_KEY = "outreachLanguage"
SHEETS_CONFIG_KEY = "sheetsConfig"


class UpdateAppSettingsRequest(BaseModel):
    outreachLanguage: Literal["bn", "en"] | None = None
    sheetsSpreadsheetId: str | None = None
    sheetsDefaultSheetName: str | None = None


class TestSheetsConnectionRequest(BaseModel):
    spreadsheetId: str | None = None
    sheetName: str | None = None


def _load_app_settings(db: Session) -> dict[str, Any]:
    lang_row = db.get(AppSetting, OUTREACH_LANGUAGE_KEY)
    sheets_row = db.get(AppSetting, SHEETS_CONFIG_KEY)
    lang = "en" if (lang_row and lang_row.value == "en") else "bn"
    raw_sheets = sheets_row.value if (sheets_row and isinstance(sheets_row.value, dict)) else {}
    return {
        "outreachLanguage": lang,
        "sheetsConfig": {
            "spreadsheetId": str(raw_sheets.get("spreadsheetId") or ""),
            "defaultSheetName": str(raw_sheets.get("defaultSheetName") or "Leads") or "Leads",
        },
    }


def _check_database(db: Session) -> dict[str, Any]:
    start = time.monotonic()
    try:
        db.execute(text("SELECT 1"))
        return {"status": "connected", "latencyMs": int((time.monotonic() - start) * 1000)}
    except Exception:
        return {"status": "disconnected", "latencyMs": None}


def _check_redis(redis_url: str) -> dict[str, Any]:
    try:
        parsed = urlparse(redis_url)
        host = parsed.hostname or "localhost"
        port = parsed.port or 6379
    except Exception:
        return {"status": "disconnected", "latencyMs": None}

    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=0.75):
            return {"status": "connected", "latencyMs": int((time.monotonic() - start) * 1000)}
    except OSError:
        return {"status": "disconnected", "latencyMs": None}


def _provider_status(configured: bool, use_mock: bool) -> str:
    if use_mock:
        return "mock"
    return "configured" if configured else "not_configured"


@router.get("/status")
def get_settings_status(
    _user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    use_mock = settings.use_mock_providers
    return {
        "success": True,
        "data": {
            "database": _check_database(db),
            "redis": _check_redis(settings.redis_url),
            "providers": {
                "gemini": _provider_status(bool(settings.gemini_api_key and settings.gemini_model), use_mock),
                "grok": _provider_status(
                    bool(settings.xai_api_key and settings.xai_model and settings.xai_base_url),
                    use_mock,
                ),
                "openAiCompat": _provider_status(
                    bool(
                        settings.openai_compat_name
                        and settings.openai_compat_base_url
                        and settings.openai_compat_api_key
                        and settings.openai_compat_model
                    ),
                    use_mock,
                ),
                "braveSearch": _provider_status(bool(settings.brave_search_api_key), use_mock),
                "googlePlaces": _provider_status(bool(settings.google_places_api_key), use_mock),
                "googleSheets": _provider_status(
                    bool(
                        (settings.google_sheets_client_email and settings.google_sheets_private_key)
                        or settings.google_sheets_service_account_json
                    ),
                    use_mock,
                ),
            },
            "mockMode": use_mock,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        },
    }


@router.get("/app")
def get_app_settings(
    _user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return {"success": True, "data": _load_app_settings(db)}


@router.put("/app")
def update_app_settings(
    body: UpdateAppSettingsRequest,
    admin: CurrentUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if (
        body.outreachLanguage is None
        and body.sheetsSpreadsheetId is None
        and body.sheetsDefaultSheetName is None
    ):
        raise AppError("At least one setting must be provided", 400, "NO_UPDATES")

    if body.outreachLanguage is not None:
        row = db.get(AppSetting, OUTREACH_LANGUAGE_KEY)
        if row is None:
            db.add(AppSetting(key=OUTREACH_LANGUAGE_KEY, value=body.outreachLanguage, updatedById=admin.id))
        else:
            row.value = body.outreachLanguage
            row.updatedById = admin.id

    if body.sheetsSpreadsheetId is not None or body.sheetsDefaultSheetName is not None:
        current = _load_app_settings(db)["sheetsConfig"]
        next_cfg = {
            "spreadsheetId": (
                body.sheetsSpreadsheetId.strip()
                if body.sheetsSpreadsheetId is not None
                else current["spreadsheetId"]
            ),
            "defaultSheetName": (
                body.sheetsDefaultSheetName.strip() or "Leads"
                if body.sheetsDefaultSheetName is not None
                else current["defaultSheetName"]
            ),
        }
        row = db.get(AppSetting, SHEETS_CONFIG_KEY)
        if row is None:
            db.add(AppSetting(key=SHEETS_CONFIG_KEY, value=next_cfg, updatedById=admin.id))
        else:
            row.value = next_cfg
            row.updatedById = admin.id

    db.commit()
    return {"success": True, "data": _load_app_settings(db)}


@router.post("/sheets/test")
def test_sheets_connection(
    body: TestSheetsConnectionRequest | None = Body(default=None),
    _user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    stored = _load_app_settings(db)["sheetsConfig"]
    spreadsheet_id = (
        (body.spreadsheetId.strip() if body and body.spreadsheetId else "")
        or stored["spreadsheetId"]
        or (settings.google_sheets_spreadsheet_id or "")
    ).strip()
    if len(spreadsheet_id) < 5:
        raise AppError("Spreadsheet ID must be at least 5 characters long", 400, "VALIDATION_ERROR")

    sheet_name = (
        (body.sheetName.strip() if body and body.sheetName else "")
        or stored["defaultSheetName"]
        or "Leads"
    )

    if settings.use_mock_providers:
        return {
            "success": True,
            "data": {
                "connected": True,
                "mock": True,
                "spreadsheetId": spreadsheet_id,
                "sheetName": sheet_name,
                "message": "Mock provider mode enabled; spreadsheet connectivity simulated.",
            },
        }

    try:
        svc = SheetsExportService(
            client=GoogleSheetsClient(settings=settings),
            settings=settings,
            use_mock=False,
        )
        res = svc.test_connection(spreadsheet_id, sheet_name)
        return {
            "success": True,
            "data": {
                "connected": res["connected"],
                "mock": res["mock"],
                "spreadsheetId": res["spreadsheetId"],
                "sheetName": res.get("sheetName"),
                "title": res.get("title"),
                "message": res.get("message"),
            },
        }
    except GoogleSheetsConfigurationError as exc:
        raise AppError(
            "Google Sheets service account credentials are not configured",
            400,
            "SHEETS_NOT_CONFIGURED",
        ) from exc
    except Exception as exc:
        raise AppError(
            f"Failed to connect to Google Spreadsheet: {exc}",
            502,
            "SHEETS_CONNECTION_FAILED",
        ) from exc
