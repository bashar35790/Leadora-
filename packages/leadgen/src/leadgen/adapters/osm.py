"""OpenStreetMap Overpass API discovery provider (ODbL, small named areas only)."""
from __future__ import annotations

import re
import time
import unicodedata
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import httpx

from ..budget import ProviderQuota
from ..config import EnvSettings, get_settings
from ..models import (
    OSM_ATTRIBUTION_TEXT,
    OSM_ATTRIBUTION_URL,
    OSM_CATEGORY_SHOP_TAGS,
    OSM_SUPPORTED_SHOP_TAGS,
    DiscoveredBusiness,
    DiscoverySearchInput,
    DiscoverySearchResult,
)

OSM_OVERPASS_PROVIDER_NAME = "OSM"
OSM_DEFAULT_OVERPASS_URL = "https://overpass-api.de/api/interpreter"

OSM_CITY_SMALL_AREAS: dict[str, tuple[str, ...]] = {
    "dhaka": (
        "Dhanmondi", "Mirpur 1", "Mirpur 10", "Uttara", "Gulshan",
        "Banani", "Mohammadpur", "Lalbagh", "Bashundhara R/A",
    ),
    "chattogram": ("Agrabad", "GEC", "Nasirabad", "Chawkbazar", "Pahaltali"),
    "chittagong": ("Agrabad", "GEC", "Nasirabad", "Chawkbazar", "Pahartali"),
    "sylhet": ("Zindabazar", "Amberkhana", "Subid Bazar"),
    "rajshahi": ("Shaheb Bazar", "Uposhohor", "Boalia"),
    "khulna": ("Sonadanga", "Khalishpur", "Boyra"),
}

_LARGE_CITY_NAMES = frozenset({
    "dhaka", "chattogram", "chittagong", "sylhet", "rajshahi",
    "khulna", "barishal", "rangpur", "mymensingh", "bangladesh",
})


class OsmOverpassError(Exception):
    def __init__(self, message: str, status: int = 0) -> None:
        super().__init__(message)
        self.status = status


def _escape_overpass_string(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


def _normalize_area_name(value: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value)).strip()


def resolve_osm_search_areas(location: str | None) -> list[str]:
    """Resolve location into small named areas; never query a whole city at once."""
    raw = _normalize_area_name(location or "")
    if not raw:
        return []
    segments = [_normalize_area_name(s) for s in raw.split(",") if _normalize_area_name(s)]
    small = [s for s in segments if s.lower() not in _LARGE_CITY_NAMES]
    if small:
        return list(dict.fromkeys(small))
    city_key = segments[0].lower() if segments else ""
    if city_key in OSM_CITY_SMALL_AREAS:
        return list(OSM_CITY_SMALL_AREAS[city_key])
    if city_key in _LARGE_CITY_NAMES:
        return []
    return [segments[0]]


def resolve_osm_shop_tags(category: str | None = None, keywords: list[str] | None = None) -> list[str]:
    terms: list[str] = []
    for text in [category or "", *(keywords or [])]:
        terms.extend([t for t in re.split(r"[^a-z0-9]+", text.lower()) if t])

    matched: list[str] = []
    seen: set[str] = set()
    for term in terms:
        if term in OSM_CATEGORY_SHOP_TAGS:
            for tag in OSM_CATEGORY_SHOP_TAGS[term]:
                if tag not in seen:
                    seen.add(tag)
                    matched.append(tag)
            continue
        for key, tags in OSM_CATEGORY_SHOP_TAGS.items():
            if term in key or key in term:
                for tag in tags:
                    if tag not in seen:
                        seen.add(tag)
                        matched.append(tag)
    return matched if matched else list(OSM_SUPPORTED_SHOP_TAGS)


def build_overpass_area_query(area_name: str, shop_tags: list[str]) -> str:
    area = _escape_overpass_string(_normalize_area_name(area_name))
    tags = shop_tags or list(OSM_SUPPORTED_SHOP_TAGS)
    tag_regex = "|".join(_escape_overpass_string(t) for t in tags)
    return "\n".join([
        "[out:json][timeout:25];",
        f'area["name"="{area}"]["boundary"="administrative"]->.searchArea;',
        "(",
        f'  nwr["shop"~"^({tag_regex})$"](area.searchArea);',
        f'  nwr["contact:shop"~"^({tag_regex})$"](area.searchArea);',
        ");",
        "out body center tags;",
    ])


def _normalize_facebook_tag(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        return ""
    if re.match(r"^https?://", trimmed, re.IGNORECASE):
        return trimmed
    if re.match(r"^(?:www\.)?(?:facebook|fb)\.com/", trimmed, re.IGNORECASE):
        return "https://" + re.sub(r"^www\.", "", trimmed, flags=re.IGNORECASE)
    slug = trimmed.lstrip("@").lstrip("/")
    return f"https://facebook.com/{slug}"


def _first_tag(tags: dict[str, str], *keys: str) -> str | None:
    for k in keys:
        val = (tags.get(k) or "").strip()
        if val:
            return val
    return None


def _infer_city(tags: dict[str, str], requested_location: str) -> str:
    tag_city = _first_tag(tags, "addr:city")
    if tag_city:
        return tag_city
    segments = [s.strip() for s in requested_location.split(",") if s.strip()]
    if segments:
        last = segments[-1]
        return "Chattogram" if last.lower() == "chittagong" else last
    return "Bangladesh"


def map_overpass_element_to_business(
    element: dict[str, Any],
    query: DiscoverySearchInput,
    area_name: str,
) -> DiscoveredBusiness | None:
    tags = element.get("tags") or {}
    name = _first_tag(tags, "name", "name:en", "operator")
    elem_type = element.get("type")
    elem_id = element.get("id")
    if not name or not elem_type or elem_id is None:
        return None

    osm_type = str(elem_type).lower()
    osm_id = f"{osm_type}/{elem_id}"
    center = element.get("center") or {}
    latitude = element.get("lat") if element.get("lat") is not None else center.get("lat")
    longitude = element.get("lon") if element.get("lon") is not None else center.get("lon")
    phone = _first_tag(tags, "phone", "contact:phone", "contact:mobile")
    website = _first_tag(tags, "website", "contact:website")
    fb_raw = _first_tag(tags, "contact:facebook", "facebook")
    fb_url = _normalize_facebook_tag(fb_raw) if fb_raw else None

    composed = ", ".join(
        part
        for part in [
            _first_tag(tags, "addr:housenumber"),
            _first_tag(tags, "addr:street"),
            _first_tag(tags, "addr:area"),
        ]
        if part
    )
    street_address = _first_tag(tags, "addr:full") or composed or _first_tag(tags, "addr:street")
    city = _infer_city(tags, query.location)
    area = _first_tag(tags, "addr:suburb", "addr:neighbourhood") or area_name
    source_url = f"https://www.openstreetmap.org/{osm_type}/{elem_id}"

    public_tags = {
        k: v.strip()
        for k, v in tags.items()
        if k
        in {
            "name", "description", "opening_hours", "phone", "contact:phone",
            "website", "contact:website", "contact:facebook", "addr:full",
            "addr:street", "addr:city", "addr:suburb", "shop", "cuisine",
        }
        and isinstance(v, str)
        and v.strip()
    }

    return DiscoveredBusiness(
        provider=OSM_OVERPASS_PROVIDER_NAME,
        external_id=osm_id,
        osm_id=osm_id,
        business_name=name,
        category=query.category,
        location=f"{street_address}, {city}" if street_address else f"{area}, {city}",
        address=street_address,
        city=city,
        latitude=float(latitude) if latitude is not None else None,
        longitude=float(longitude) if longitude is not None else None,
        website_url=website,
        facebook_url=fb_url,
        phone=phone,
        source_url=source_url,
        metadata={
            "provider": OSM_OVERPASS_PROVIDER_NAME,
            "osmId": osm_id,
            "osmType": osm_type,
            "osmArea": area_name,
            "attribution": OSM_ATTRIBUTION_TEXT,
            "attributionUrl": OSM_ATTRIBUTION_URL,
            "shop": tags.get("shop"),
            "tags": public_tags,
        },
    )


class OsmOverpassProvider:
    name = OSM_OVERPASS_PROVIDER_NAME
    manages_quota = True

    def __init__(
        self,
        *,
        endpoint: str | None = None,
        settings: EnvSettings | None = None,
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        timeout_s: float = 25.0,
        max_retries: int = 2,
        base_delay_s: float = 1.0,
        min_interval_s: float = 1.0,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        cfg = settings or get_settings()
        self.endpoint = (endpoint or cfg.osm_overpass_url or OSM_DEFAULT_OVERPASS_URL).strip()
        self._client = http_client or httpx.Client(timeout=timeout_s)
        self.quota = quota
        self.max_retries = max(0, max_retries)
        self.base_delay_s = max(0.0, base_delay_s)
        self.min_interval_s = max(0.0, min_interval_s)
        self._sleep = sleep
        self._last_request_at: float | None = None

    def _apply_rate_limit(self) -> None:
        if self._last_request_at is not None and self.min_interval_s > 0:
            wait = self._last_request_at + self.min_interval_s - time.monotonic()
            if wait > 0:
                self._sleep(wait)
        self._last_request_at = time.monotonic()

    def _execute_query(self, ql: str) -> tuple[dict[str, Any] | None, bool]:
        attempt = 0
        while True:
            if self.quota is not None:
                q_res = self.quota.consume(OSM_OVERPASS_PROVIDER_NAME)
                if not q_res.allowed:
                    return None, True

            self._apply_rate_limit()
            try:
                resp = self._client.post(
                    self.endpoint,
                    data={"data": ql},
                    headers={
                        "Accept": "application/json",
                        "User-Agent": "DokanMela-LeadFinder/1.0 (OSM Overpass)",
                    },
                )
            except httpx.HTTPError as exc:
                if attempt >= self.max_retries:
                    raise OsmOverpassError(f"OpenStreetMap Overpass request failed: {exc}") from exc
                self._sleep(min(8.0, self.base_delay_s * (2**attempt)))
                attempt += 1
                continue

            if 200 <= resp.status_code < 300:
                try:
                    return resp.json(), False
                except ValueError as exc:
                    raise OsmOverpassError("OpenStreetMap Overpass returned invalid JSON", resp.status_code) from exc

            if not (resp.status_code == 429 or resp.status_code >= 500) or attempt >= self.max_retries:
                raise OsmOverpassError(
                    f"OpenStreetMap Overpass request failed with status {resp.status_code}",
                    resp.status_code,
                )

            self._sleep(min(8.0, self.base_delay_s * (2**attempt)))
            attempt += 1

    def search(self, query: DiscoverySearchInput) -> DiscoverySearchResult:
        areas = resolve_osm_search_areas(query.location)
        shop_tags = resolve_osm_shop_tags(query.category, query.keywords)
        limit = max(1, min(int(query.limit), 200))

        if not areas:
            return DiscoverySearchResult(
                provider=self.name,
                businesses=[],
                fetched_at=datetime.now(timezone.utc),
                metadata={
                    "provider": self.name,
                    "skipped": True,
                    "skippedReason": "AREA_REQUIRED",
                    "message": "Choose a small named area such as Mirpur 1, Mirpur 10, or Dhanmondi",
                },
            )

        businesses: list[DiscoveredBusiness] = []
        seen: set[str] = set()
        quota_skipped = False

        for area in areas:
            if len(businesses) >= limit:
                break
            ql = build_overpass_area_query(area, shop_tags)
            payload, skipped = self._execute_query(ql)
            if skipped:
                quota_skipped = True
                break
            for element in (payload or {}).get("elements") or []:
                mapped = map_overpass_element_to_business(element, query, area)
                if not mapped or not mapped.osm_id or mapped.osm_id in seen:
                    continue
                seen.add(mapped.osm_id)
                businesses.append(mapped)
                if len(businesses) >= limit:
                    break

        return DiscoverySearchResult(
            provider=self.name,
            businesses=businesses,
            fetched_at=datetime.now(timezone.utc),
            metadata={
                "provider": self.name,
                "attribution": OSM_ATTRIBUTION_TEXT,
                "attributionUrl": OSM_ATTRIBUTION_URL,
                "requestedAreas": areas,
                "shopTags": shop_tags,
                "quotaSkipped": quota_skipped,
                "skipped": quota_skipped,
                "skippedReason": "QUOTA_EXHAUSTED" if quota_skipped else None,
                "requestedLimit": limit,
            },
        )
