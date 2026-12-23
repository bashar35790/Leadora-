"""Brave Search transient web discovery provider (results never cached or stored raw)."""
from __future__ import annotations

import html
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

from ..budget import ProviderQuota
from ..models import DiscoveredBusiness, DiscoverySearchInput, DiscoverySearchResult
from ..text_utils import canonicalize_facebook_url

BRAVE_SEARCH_PROVIDER_NAME = "BRAVE_SEARCH"
BRAVE_SEARCH_WEB_ENDPOINT = "https://api.search.brave.com/res/v1/web/search"
_FACEBOOK_HOSTS = {"facebook.com", "fb.com", "fb.me", "fb.watch"}
_URL_RE = re.compile(
    r"(?:https?://)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,})(?::\d{2,5})?(?:/[^\s\"'<>()]*)?",
    re.IGNORECASE,
)


class BraveSearchError(Exception):
    def __init__(self, message: str, status: int = 0) -> None:
        super().__init__(message)
        self.status = status


def build_brave_queries(category: str, location: str, keywords: list[str] | None = None) -> list[str]:
    cat = category.strip()
    loc = location.strip()
    kw_part = " ".join(k.strip() for k in (keywords or []) if k.strip())
    queries = [f'site:facebook.com "{cat}" "{loc}" Bangladesh']
    if kw_part:
        queries.append(f'site:facebook.com "{cat}" {kw_part} "{loc}" Bangladesh')
    return queries


def _is_facebook_domain(hostname: str) -> bool:
    norm = re.sub(r"^www\.", "", hostname.strip().lower())
    return any(norm == h or norm.endswith(f".{h}") for h in _FACEBOOK_HOSTS)


def _clean_text(value: str | None) -> str:
    if not value:
        return ""
    stripped = re.sub(r"<[^>]*>", "", html.unescape(value))
    return re.sub(r"\s+", " ", stripped).strip()


def _normalize_candidate(raw: str) -> dict[str, Any] | None:
    trimmed = raw.strip().rstrip(".,;:!?)]}>'\"")
    if not trimmed or "@" in trimmed:
        return None
    with_proto = trimmed if re.match(r"^[a-z][a-z0-9+.-]*://", trimmed, re.IGNORECASE) else f"https://{trimmed}"
    try:
        parsed = urlparse(with_proto)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    hostname = parsed.hostname.lower().rstrip(".")
    domain = re.sub(r"^www\.", "", hostname)
    if "." not in domain:
        return None
    clean_url = parsed._replace(fragment="").geturl()
    return {"url": clean_url, "domain": domain, "is_facebook": _is_facebook_domain(hostname)}


def extract_candidate_links(text: str) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for m in _URL_RE.finditer(text):
        if m.start() > 0 and text[m.start() - 1] == "@":
            continue
        cand = _normalize_candidate(m.group(0))
        if cand and cand["url"] not in seen:
            seen.add(cand["url"])
            results.append(cand)
    return results


@dataclass
class BraveSearchItem:
    title: str
    url: str
    description: str | None
    domain: str | None
    is_facebook: bool
    candidates: list[dict[str, Any]] = field(default_factory=list)


def parse_brave_search_response(payload: dict[str, Any]) -> list[BraveSearchItem]:
    raw_results = (payload.get("web") or {}).get("results") or []
    items: list[BraveSearchItem] = []
    for res in raw_results:
        raw_url = (res.get("url") or "").strip()
        if not raw_url:
            continue
        title = _clean_text(res.get("title"))
        desc = _clean_text(res.get("description"))
        primary = _normalize_candidate(raw_url)
        cands: list[dict[str, Any]] = []
        seen: set[str] = set()
        for c in ([primary] if primary else []) + extract_candidate_links(f"{title} {desc}".strip()):
            if c and c["url"] not in seen:
                seen.add(c["url"])
                cands.append(c)
        items.append(
            BraveSearchItem(
                title=title,
                url=primary["url"] if primary else raw_url,
                description=desc or None,
                domain=primary["domain"] if primary else None,
                is_facebook=primary["is_facebook"] if primary else False,
                candidates=cands,
            )
        )
    return items


class BraveSearchProvider:
    name = BRAVE_SEARCH_PROVIDER_NAME
    manages_quota = True

    def __init__(
        self,
        api_key: str,
        *,
        endpoint: str = BRAVE_SEARCH_WEB_ENDPOINT,
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        max_retries: int = 2,
        min_interval_s: float = 1.0,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("Brave Search API key is required")
        self.api_key = cleaned
        self.endpoint = endpoint
        self._client = http_client or httpx.Client(timeout=15.0)
        self.quota = quota
        self.max_retries = max(0, max_retries)
        self.min_interval_s = max(0.0, min_interval_s)
        self._sleep = sleep
        self._last_request_at = 0.0

    def _fetch_query(self, q: str, count: int) -> tuple[dict[str, Any] | None, bool]:
        attempt = 0
        while True:
            if self.quota is not None:
                q_res = self.quota.consume(self.name)
                if not q_res.allowed:
                    return None, True

            wait = self._last_request_at + self.min_interval_s - time.monotonic()
            if wait > 0:
                self._sleep(wait)
            self._last_request_at = time.monotonic()

            try:
                resp = self._client.get(
                    self.endpoint,
                    params={"q": q, "count": str(max(1, min(count, 20))), "country": "bd", "search_lang": "en"},
                    headers={
                        "Accept": "application/json",
                        "X-Subscription-Token": self.api_key,
                    },
                )
            except httpx.HTTPError as exc:
                if attempt >= self.max_retries:
                    raise BraveSearchError(f"Brave Search network error: {exc}") from exc
                self._sleep(min(8.0, 0.5 * (2**attempt)))
                attempt += 1
                continue

            if 200 <= resp.status_code < 300:
                return resp.json(), False

            if resp.status_code not in (408, 429) and resp.status_code < 500 or attempt >= self.max_retries:
                raise BraveSearchError(f"Brave Search failed with status {resp.status_code}", resp.status_code)

            self._sleep(min(8.0, 0.5 * (2**attempt)))
            attempt += 1

    def search(self, query: DiscoverySearchInput) -> DiscoverySearchResult:
        queries = build_brave_queries(query.category, query.location, query.keywords)
        businesses: list[DiscoveredBusiness] = []
        seen_fb: set[str] = set()
        quota_skipped = False
        city = query.location.split(",")[-1].strip() or query.location

        for q in queries:
            if len(businesses) >= query.limit:
                break
            payload, skipped = self._fetch_query(q, min(query.limit, 20))
            if skipped:
                quota_skipped = True
                break
            for item in parse_brave_search_response(payload or {}):
                fb_url = canonicalize_facebook_url(item.url) if item.is_facebook else None
                if not fb_url:
                    for c in item.candidates:
                        if c.get("is_facebook"):
                            fb_url = canonicalize_facebook_url(c["url"])
                            if fb_url:
                                break
                if not fb_url or fb_url in seen_fb:
                    continue
                seen_fb.add(fb_url)
                name = re.sub(r"\s*[-|]\s*Facebook.*$", "", item.title, flags=re.IGNORECASE).strip() or fb_url.split("/")[-1]
                website_cand = next(
                    (c["url"] for c in item.candidates if not c.get("is_facebook")),
                    None,
                )
                businesses.append(
                    DiscoveredBusiness(
                        provider=self.name,
                        external_id=fb_url,
                        business_name=name,
                        category=query.category,
                        location=query.location,
                        city=city,
                        website_url=website_cand,
                        facebook_url=fb_url,
                        track="B",
                        source_url=fb_url,
                        metadata={
                            "provider": self.name,
                            "snippet": item.description or item.title,
                        },
                    )
                )
                if len(businesses) >= query.limit:
                    break

        return DiscoverySearchResult(
            provider=self.name,
            businesses=businesses,
            fetched_at=datetime.now(timezone.utc),
            metadata={
                "provider": self.name,
                "skipped": quota_skipped,
                "skippedReason": "QUOTA_EXHAUSTED" if quota_skipped else None,
            },
        )
