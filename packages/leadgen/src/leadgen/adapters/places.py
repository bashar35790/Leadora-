"""Google Places API (New) verify-mode provider and TTL cache metadata service."""
from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..budget import ProviderQuota
from ..db import LeadSource, new_uuid

GOOGLE_PLACES_PROVIDER_NAME = "GOOGLE_PLACES"
PLACES_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACES_VERIFY_FIELD_MASK = "places.id,places.websiteUri"
DEFAULT_PLACES_CACHE_TTL_DAYS = 30
_RETRY_STATUSES = {429, 500, 502, 503, 504}


class GooglePlacesError(Exception):
    def __init__(self, message: str, status: int = 0) -> None:
        super().__init__(message)
        self.status = status


@dataclass
class GooglePlacesVerifyResult:
    place_id: str | None
    website_uri: str | None
    has_website: bool
    skipped: bool = False
    skipped_reason: str | None = None


class GooglePlacesVerifyProvider:
    """Verify-mode Google Places client: requests only places.id and places.websiteUri."""

    name = GOOGLE_PLACES_PROVIDER_NAME

    def __init__(
        self,
        api_key: str,
        *,
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        max_retries: int = 2,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("GOOGLE_PLACES_API_KEY is required")
        self.api_key = cleaned
        self._client = http_client or httpx.Client(timeout=15.0)
        self.quota = quota
        self.max_retries = max(0, max_retries)
        self._sleep = sleep

    def verify(
        self,
        business_name: str,
        area: str,
        *,
        skip_quota_check: bool = False,
    ) -> GooglePlacesVerifyResult:
        if not skip_quota_check and self.quota is not None:
            q_res = self.quota.consume(GOOGLE_PLACES_PROVIDER_NAME)
            if not q_res.allowed:
                return GooglePlacesVerifyResult(
                    place_id=None,
                    website_uri=None,
                    has_website=False,
                    skipped=True,
                    skipped_reason="QUOTA_EXHAUSTED",
                )

        query_text = f"{business_name.strip()} {area.strip()} Bangladesh".strip()
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.api_key,
            "X-Goog-FieldMask": PLACES_VERIFY_FIELD_MASK,
        }
        body = {
            "textQuery": query_text,
            "pageSize": 1,
            "languageCode": "en",
            "regionCode": "BD",
        }

        last_resp: httpx.Response | None = None
        for attempt in range(self.max_retries + 1):
            try:
                resp = self._client.post(PLACES_SEARCH_URL, headers=headers, json=body)
            except httpx.HTTPError as exc:
                if attempt >= self.max_retries:
                    raise GooglePlacesError(f"Places verify network error: {exc}") from exc
                self._sleep(2**attempt)
                continue

            if resp.status_code in _RETRY_STATUSES and attempt < self.max_retries:
                last_resp = resp
                self._sleep(2**attempt)
                continue

            if resp.status_code >= 400:
                raise GooglePlacesError(
                    f"Places API error ({resp.status_code}): {resp.text[:300]}",
                    resp.status_code,
                )

            data = resp.json() or {}
            places = data.get("places") or []
            if not places:
                return GooglePlacesVerifyResult(place_id=None, website_uri=None, has_website=False)
            first = places[0]
            website_uri = (first.get("websiteUri") or "").strip() or None
            return GooglePlacesVerifyResult(
                place_id=first.get("id"),
                website_uri=website_uri,
                has_website=bool(website_uri),
            )

        status = last_resp.status_code if last_resp is not None else 503
        raise GooglePlacesError(f"Places API failed after retries ({status})", status)


class PlacesCacheService:
    """Persists Google Place ID permanently and sets refreshAfter TTL on non-ID fields."""

    def __init__(self, session: Session, ttl_days: int = DEFAULT_PLACES_CACHE_TTL_DAYS) -> None:
        self.session = session
        self.ttl_days = ttl_days

    def record_place_source(
        self,
        *,
        lead_id: str,
        place_id: str,
        fields: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
        now: datetime | None = None,
    ) -> LeadSource:
        dt = now or datetime.now(timezone.utc)
        refresh_after = dt + timedelta(days=self.ttl_days)
        existing = self.session.scalar(
            select(LeadSource).where(
                LeadSource.leadId == lead_id,
                LeadSource.provider == GOOGLE_PLACES_PROVIDER_NAME,
            )
        )
        payload = {**(metadata or {})}
        if fields:
            payload["cachedFields"] = {k: v for k, v in fields.items() if v is not None}

        if existing is not None:
            existing.externalId = place_id
            existing.metadata_ = payload
            existing.collectedAt = dt
            existing.refreshAfter = refresh_after
            self.session.flush()
            return existing

        src = LeadSource(
            id=new_uuid(),
            leadId=lead_id,
            provider=GOOGLE_PLACES_PROVIDER_NAME,
            externalId=place_id,
            sourceUrl=f"https://www.google.com/maps/place/?q=place_id:{place_id}",
            metadata_=payload,
            collectedAt=dt,
            refreshAfter=refresh_after,
        )
        self.session.add(src)
        self.session.flush()
        return src
