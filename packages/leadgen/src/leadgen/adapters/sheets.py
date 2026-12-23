"""Google Sheets v4 Service Account client and 14-column exporter (with mock mode)."""
from __future__ import annotations

import json
import time
from typing import Any
from urllib.parse import quote

import httpx
import jwt

from ..config import EnvSettings, get_settings

DEFAULT_SHEET_NAME = "Leads"
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets"

LEAD_EXPORT_HEADERS: tuple[str, ...] = (
    "Business Name",
    "Category",
    "Location",
    "Facebook URL",
    "Website URL",
    "Website Status",
    "Phone",
    "Email",
    "WhatsApp",
    "Lead Score",
    "Lead Status",
    "Source URL",
    "Contact Verification",
    "Date Collected",
)


class GoogleSheetsConfigurationError(Exception):
    pass


class SheetsExportError(Exception):
    pass


def format_sheet_a1_range(sheet_name: str, cells: str) -> str:
    escaped = sheet_name.replace("'", "''")
    return f"'{escaped}'!{cells}"


def has_matching_export_headers(header_row: list[Any] | None) -> bool:
    if not header_row or len(header_row) < len(LEAD_EXPORT_HEADERS):
        return False
    return all(
        isinstance(header_row[idx], str) and header_row[idx].strip().lower() == expected.lower()
        for idx, expected in enumerate(LEAD_EXPORT_HEADERS)
    )


def _is_row_empty(row: list[Any] | None) -> bool:
    if not row:
        return True
    return all(cell is None or str(cell).strip() == "" for cell in row)


class GoogleSheetsClient:
    """Service Account OAuth2 JWT token minting and Google Sheets v4 REST calls."""

    def __init__(self, settings: EnvSettings | None = None, http_client: httpx.Client | None = None) -> None:
        self.settings = settings or get_settings()
        self._client = http_client or httpx.Client(timeout=20.0)
        self._cached_token: str | None = None
        self._token_expires_at = 0.0

    def _resolve_credentials(self) -> tuple[str, str]:
        if self.settings.google_sheets_service_account_json:
            try:
                data = json.loads(self.settings.google_sheets_service_account_json)
                email = (data.get("client_email") or "").strip()
                key = (data.get("private_key") or "").replace("\\n", "\n").strip()
                if email and key:
                    return email, key
            except json.JSONDecodeError as exc:
                raise GoogleSheetsConfigurationError(f"Invalid GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON: {exc}") from exc

        email = (self.settings.google_sheets_client_email or "").strip()
        key = (self.settings.google_sheets_private_key or "").replace("\\n", "\n").strip()
        if not email or not key:
            raise GoogleSheetsConfigurationError("Google Sheets service account credentials are not configured")
        return email, key

    def get_access_token(self) -> str:
        now = time.time()
        if self._cached_token and now < self._token_expires_at - 60:
            return self._cached_token

        email, private_key = self._resolve_credentials()
        assertion = jwt.encode(
            {
                "iss": email,
                "scope": SHEETS_SCOPE,
                "aud": GOOGLE_TOKEN_URL,
                "iat": int(now),
                "exp": int(now) + 3600,
            },
            private_key,
            algorithm="RS256",
        )
        resp = self._client.post(
            GOOGLE_TOKEN_URL,
            data={
                "grant_type": "urn:ietf:grant-type:jwt-bearer",
                "assertion": assertion,
            },
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Google OAuth token exchange failed ({resp.status_code}): {resp.text[:300]}")
        payload = resp.json()
        token = payload.get("access_token")
        if not token:
            raise SheetsExportError("Google OAuth response did not include access_token")
        self._cached_token = token
        self._token_expires_at = now + int(payload.get("expires_in", 3600))
        return token

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.get_access_token()}"}

    def get_spreadsheet(self, spreadsheet_id: str, fields: str = "properties.title,sheets.properties.title") -> dict[str, Any]:
        resp = self._client.get(
            f"{SHEETS_API_BASE}/{quote(spreadsheet_id, safe='')}",
            params={"fields": fields},
            headers=self._headers(),
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Failed to read spreadsheet ({resp.status_code}): {resp.text[:300]}")
        return resp.json()

    def add_sheet(self, spreadsheet_id: str, sheet_name: str) -> None:
        resp = self._client.post(
            f"{SHEETS_API_BASE}/{quote(spreadsheet_id, safe='')}:batchUpdate",
            headers=self._headers(),
            json={"requests": [{"addSheet": {"properties": {"title": sheet_name}}}]},
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Failed to create sheet tab ({resp.status_code}): {resp.text[:300]}")

    def get_values(self, spreadsheet_id: str, a1_range: str) -> list[list[Any]]:
        resp = self._client.get(
            f"{SHEETS_API_BASE}/{quote(spreadsheet_id, safe='')}/values/{quote(a1_range, safe='')}",
            headers=self._headers(),
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Failed to read sheet range ({resp.status_code}): {resp.text[:300]}")
        return (resp.json() or {}).get("values") or []

    def update_values(self, spreadsheet_id: str, a1_range: str, values: list[list[Any]]) -> None:
        resp = self._client.put(
            f"{SHEETS_API_BASE}/{quote(spreadsheet_id, safe='')}/values/{quote(a1_range, safe='')}",
            params={"valueInputOption": "RAW"},
            headers=self._headers(),
            json={"values": values},
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Failed to update sheet range ({resp.status_code}): {resp.text[:300]}")

    def append_values(self, spreadsheet_id: str, a1_range: str, values: list[list[Any]]) -> dict[str, Any]:
        resp = self._client.post(
            f"{SHEETS_API_BASE}/{quote(spreadsheet_id, safe='')}/values/{quote(a1_range, safe='')}:append",
            params={"valueInputOption": "RAW", "insertDataOption": "INSERT_ROWS"},
            headers=self._headers(),
            json={"values": values},
        )
        if resp.status_code >= 400:
            raise SheetsExportError(f"Failed to append sheet rows ({resp.status_code}): {resp.text[:300]}")
        return resp.json() or {}


class SheetsExportService:
    """Coordinates header validation/init and idempotent row append."""

    def __init__(
        self,
        *,
        client: GoogleSheetsClient | None = None,
        settings: EnvSettings | None = None,
        use_mock: bool | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.client = client or GoogleSheetsClient(settings=self.settings)
        self.use_mock = self.settings.use_mock_providers if use_mock is None else use_mock
        self._mock_sheets: dict[str, list[list[Any]]] = {}

    def test_connection(self, spreadsheet_id: str, sheet_name: str = DEFAULT_SHEET_NAME) -> dict[str, Any]:
        sid = spreadsheet_id.strip()
        if not sid:
            raise SheetsExportError("Spreadsheet ID is required")
        tab = sheet_name.strip() or DEFAULT_SHEET_NAME

        if self.use_mock:
            return {
                "provider": "MOCK_GOOGLE_SHEETS",
                "connected": True,
                "mock": True,
                "spreadsheetId": sid,
                "sheetName": tab,
                "title": f"Mock Spreadsheet ({sid})",
                "message": "Mock provider mode enabled; spreadsheet connectivity simulated.",
            }

        meta = self.client.get_spreadsheet(sid)
        title = (meta.get("properties") or {}).get("title")
        exists = any(
            (s.get("properties") or {}).get("title") == tab
            for s in (meta.get("sheets") or [])
        )
        return {
            "provider": "GOOGLE_SHEETS",
            "connected": True,
            "mock": False,
            "spreadsheetId": sid,
            "sheetName": tab,
            "title": title,
            "message": (
                f'Connected to "{title or sid}" ({tab}).'
                if exists
                else f'Connected to "{title or sid}". Sheet "{tab}" will be initialized on export.'
            ),
        }

    def ensure_headers(self, spreadsheet_id: str, sheet_name: str = DEFAULT_SHEET_NAME) -> dict[str, Any]:
        sid = spreadsheet_id.strip()
        tab = sheet_name.strip() or DEFAULT_SHEET_NAME
        if self.use_mock:
            key = f"{sid}::{tab}"
            rows = self._mock_sheets.get(key)
            if not rows:
                self._mock_sheets[key] = [list(LEAD_EXPORT_HEADERS)]
                return {"headers_initialized": True, "sheet_created": rows is None, "mock": True}
            if not has_matching_export_headers(rows[0]):
                raise SheetsExportError(f'Sheet "{tab}" already contains unexpected headers in row 1')
            return {"headers_initialized": False, "sheet_created": False, "mock": True}

        meta = self.client.get_spreadsheet(sid, fields="sheets.properties.title")
        exists = any((s.get("properties") or {}).get("title") == tab for s in (meta.get("sheets") or []))
        if not exists:
            self.client.add_sheet(sid, tab)

        header_range = format_sheet_a1_range(tab, "A1:N1")
        values = self.client.get_values(sid, header_range)
        first_row = values[0] if values else None
        if _is_row_empty(first_row):
            self.client.update_values(sid, header_range, [list(LEAD_EXPORT_HEADERS)])
            return {"headers_initialized": True, "sheet_created": not exists, "mock": False}
        if not has_matching_export_headers(first_row):
            raise SheetsExportError(f'Sheet "{tab}" already contains unexpected headers in row 1')
        return {"headers_initialized": False, "sheet_created": not exists, "mock": False}

    def append_rows(
        self, spreadsheet_id: str, rows: list[list[Any]], sheet_name: str = DEFAULT_SHEET_NAME
    ) -> dict[str, Any]:
        sid = spreadsheet_id.strip()
        tab = sheet_name.strip() or DEFAULT_SHEET_NAME
        header_info = self.ensure_headers(sid, tab)
        if not rows:
            return {
                "spreadsheetId": sid,
                "sheetName": tab,
                "updatedRows": 0,
                "updatedRange": None,
                "mock": self.use_mock,
                **header_info,
            }

        if self.use_mock:
            key = f"{sid}::{tab}"
            stored = self._mock_sheets.setdefault(key, [list(LEAD_EXPORT_HEADERS)])
            start_row = len(stored) + 1
            stored.extend(rows)
            return {
                "spreadsheetId": sid,
                "sheetName": tab,
                "updatedRows": len(rows),
                "updatedRange": format_sheet_a1_range(tab, f"A{start_row}:N{len(stored)}"),
                "mock": True,
                **header_info,
            }

        res = self.client.append_values(sid, format_sheet_a1_range(tab, "A:N"), rows)
        updates = res.get("updates") or {}
        return {
            "spreadsheetId": sid,
            "sheetName": tab,
            "updatedRows": updates.get("updatedRows", len(rows)),
            "updatedRange": updates.get("updatedRange"),
            "mock": False,
            **header_info,
        }
