"""Optional Meta Graph API adapter with graceful missing-credentials fallback."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from ..config import EnvSettings, get_settings


@dataclass
class MetaPageResult:
    configured: bool
    verified: bool = False
    page_id: str | None = None
    name: str | None = None
    website: str | None = None
    phone: str | None = None


class MetaGraphProvider:
    """Optional public page lookup when META_ACCESS_TOKEN is configured."""

    def __init__(self, settings: EnvSettings | None = None, http_client: httpx.Client | None = None) -> None:
        self.settings = settings or get_settings()
        self._client = http_client or httpx.Client(timeout=10.0)

    @property
    def is_configured(self) -> bool:
        return bool(self.settings.meta_access_token)

    def lookup_page(self, page_identifier: str) -> MetaPageResult:
        if not self.is_configured or not page_identifier.strip():
            return MetaPageResult(configured=False)
        try:
            resp = self._client.get(
                f"https://graph.facebook.com/v20.0/{page_identifier.strip()}",
                params={
                    "fields": "id,name,website,phone",
                    "access_token": self.settings.meta_access_token,
                },
            )
            if resp.status_code != 200:
                return MetaPageResult(configured=True, verified=False)
            data: dict[str, Any] = resp.json() or {}
            return MetaPageResult(
                configured=True,
                verified=True,
                page_id=data.get("id"),
                name=data.get("name"),
                website=data.get("website"),
                phone=data.get("phone"),
            )
        except Exception:
            return MetaPageResult(configured=True, verified=False)
