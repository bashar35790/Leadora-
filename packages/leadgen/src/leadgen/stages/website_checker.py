"""Website verification engine with SSRF protection, parked detection, identity match, and 24h Redis cache."""
from __future__ import annotations

import html
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone

from ..cache import CACHE_TTL_WEBSITE_CHECK, CacheKeys, CacheService, cache_service
from ..models import PARKED_DOMAIN_KEYWORDS, WebsiteStatus
from ..text_utils import normalize_business_name
from .domain_classifier import DomainClassification, DomainClassifierService
from .safe_http import SafeHttpProbeResult, SafeHttpService
from .ssrf_guard import SsrfError

MAX_EVIDENCE_SNIPPET_LENGTH = 280
IDENTITY_MATCH_THRESHOLD = 0.6

GENERIC_BUSINESS_NAME_TOKENS = frozenset({
    "and", "bangladesh", "bd", "boutique", "brand", "clothing", "co",
    "company", "enterprise", "enterprises", "fashion", "house", "limited",
    "ltd", "official", "online", "shop", "store", "the", "traders", "trading",
})

_META_TAG_KEYS = frozenset({
    "application-name", "description", "keywords", "og:description",
    "og:site_name", "og:title", "twitter:description", "twitter:title",
})

_TITLE_RE = re.compile(r"<title\b[^>]*>([\s\S]*?)</title>", re.IGNORECASE)
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_META_ATTR_RE = re.compile(
    r"([a-z_:][\w:.-]*)\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s\"'=<>`]+))",
    re.IGNORECASE,
)


def _shorten(value: str, max_len: int = MAX_EVIDENCE_SNIPPET_LENGTH) -> str:
    collapsed = re.sub(r"\s+", " ", value).strip()
    if len(collapsed) <= max_len:
        return collapsed
    return f"{collapsed[: max_len - 1].rstrip()}…"


def _to_plain_text(value: str) -> str:
    no_scripts = re.sub(r"<(script|style)\b[^>]*>[\s\S]*?</\1>", " ", value, flags=re.IGNORECASE)
    no_tags = re.sub(r"<[^>]*>", " ", no_scripts)
    return re.sub(r"\s+", " ", html.unescape(no_tags)).strip()


def extract_html_title(raw_html: str) -> str | None:
    m = _TITLE_RE.search(raw_html)
    if not m:
        return None
    title = _to_plain_text(m.group(1))
    return title or None


def extract_html_meta_contents(raw_html: str) -> list[str]:
    values: list[str] = []
    for tag in _META_TAG_RE.findall(raw_html):
        attrs: dict[str, str] = {}
        for m in _META_ATTR_RE.finditer(tag):
            attrs[m.group(1).lower()] = html.unescape(m.group(2) or m.group(3) or m.group(4) or "")
        key = (attrs.get("name") or attrs.get("property") or attrs.get("http-equiv") or "").lower()
        if key not in _META_TAG_KEYS:
            continue
        content = _to_plain_text(attrs.get("content", ""))
        if content:
            values.append(content)
    return values


def find_parked_domain_keyword(text: str) -> tuple[str, int] | None:
    haystack = text.lower()
    for kw in PARKED_DOMAIN_KEYWORDS:
        idx = haystack.find(kw)
        if idx >= 0:
            return kw, idx
    return None


def _is_html_probe(probe: SafeHttpProbeResult) -> bool:
    ctype = (probe.content_type or "").lower()
    if "html" in ctype or "xhtml" in ctype:
        return True
    if any(
        ctype.startswith(prefix) or token in ctype
        for prefix, token in [("image/", "image/"), ("audio/", "audio/"), ("video/", "video/")]
    ) or any(tok in ctype for tok in ("pdf", "json", "xml")):
        return False
    return bool(re.search(r"<html[\s>]|<title[\s>]", probe.body or "", re.IGNORECASE))


@dataclass
class IdentityMatchResult:
    matches: bool
    matched_tokens: list[str]
    missing_tokens: list[str]
    ratio: float


def match_business_identity(
    business_name: str, title: str | None, meta_contents: list[str]
) -> IdentityMatchResult:
    norm_name = normalize_business_name(business_name)
    norm_haystack = normalize_business_name(" ".join(x for x in [title, *meta_contents] if x))
    name_tokens = [t for t in norm_name.split(" ") if t]
    distinctive = [t for t in name_tokens if len(t) >= 2 and t not in GENERIC_BUSINESS_NAME_TOKENS]
    tokens = distinctive if distinctive else name_tokens
    haystack_tokens = set(t for t in norm_haystack.split(" ") if t)
    matched = [t for t in tokens if t in haystack_tokens or t in norm_haystack]
    missing = [t for t in tokens if t not in matched]
    ratio = len(matched) / len(tokens) if tokens else 0.0
    exact = bool(norm_name and norm_name in norm_haystack)
    matches = exact or (bool(tokens) and bool(matched) and ratio >= IDENTITY_MATCH_THRESHOLD)
    return IdentityMatchResult(
        matches=matches,
        matched_tokens=matched,
        missing_tokens=missing,
        ratio=ratio,
    )


@dataclass
class WebsiteCandidateCheck:
    candidate_url: str
    status: WebsiteStatus
    reason: str
    final_url: str | None = None
    normalized_domain: str | None = None
    http_status: int | None = None
    title: str | None = None
    snippet: str | None = None
    error: str | None = None


@dataclass
class WebsiteCheckResult:
    business_name: str
    status: WebsiteStatus
    reason: str
    website_url: str | None
    normalized_domain: str | None
    checked_at: datetime
    evidence_snippet: str | None
    evidence_url: str | None
    candidates: list[WebsiteCandidateCheck] = field(default_factory=list)


class WebsiteCheckerService:
    def __init__(
        self,
        *,
        http: SafeHttpService | None = None,
        classifier: DomainClassifierService | None = None,
        cache: CacheService | None = None,
    ) -> None:
        self.http = http or SafeHttpService()
        self.classifier = classifier or DomainClassifierService()
        self.cache = cache or cache_service

    def check(
        self,
        *,
        business_name: str,
        candidate_url: str | None = None,
        candidate_urls: list[str] | None = None,
        now: datetime | None = None,
        refresh: bool = False,
    ) -> WebsiteCheckResult:
        bname = (business_name or "").strip()
        checked_at = now or datetime.now(timezone.utc)
        candidates = self._collect_candidates(candidate_url, candidate_urls)

        should_cache = len(candidates) == 1 and not refresh
        if should_cache:
            domain = self.classifier.classify(candidates[0]).domain or "unknown"
            cached = self.cache.get(CacheKeys.website_check(domain))
            if isinstance(cached, dict) and cached.get("status"):
                return WebsiteCheckResult(
                    business_name=bname,
                    status=WebsiteStatus(cached["status"]),
                    reason=str(cached.get("reason") or "CACHED"),
                    website_url=cached.get("website_url"),
                    normalized_domain=cached.get("normalized_domain"),
                    checked_at=checked_at,
                    evidence_snippet=cached.get("evidence_snippet"),
                    evidence_url=cached.get("evidence_url"),
                    candidates=[],
                )

        if not candidates:
            return WebsiteCheckResult(
                business_name=bname,
                status=WebsiteStatus.NO_WEBSITE_FOUND,
                reason="NO_CANDIDATE",
                website_url=None,
                normalized_domain=None,
                checked_at=checked_at,
                evidence_snippet="No candidate website URL was discovered through configured sources.",
                evidence_url=None,
                candidates=[],
            )

        evidence = [self._check_candidate(c, bname) for c in candidates]
        result = self._aggregate(bname, evidence, checked_at)

        if should_cache and result.normalized_domain:
            self.cache.set(
                CacheKeys.website_check(result.normalized_domain),
                {
                    "status": result.status.value,
                    "reason": result.reason,
                    "website_url": result.website_url,
                    "normalized_domain": result.normalized_domain,
                    "evidence_snippet": result.evidence_snippet,
                    "evidence_url": result.evidence_url,
                },
                CACHE_TTL_WEBSITE_CHECK,
            )

        return result

    @staticmethod
    def _collect_candidates(primary: str | None, extra: list[str] | None) -> list[str]:
        seen: set[str] = set()
        out: list[str] = []
        for raw in [primary, *(extra or [])]:
            val = (raw or "").strip()
            if val and val.lower() not in seen:
                seen.add(val.lower())
                out.append(val)
        return out

    def _check_candidate(self, candidate_url: str, business_name: str) -> WebsiteCandidateCheck:
        cls: DomainClassification = self.classifier.classify(candidate_url)
        if cls.category == "INVALID" or not cls.url:
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="INVALID_URL",
                snippet=_shorten(f"Invalid candidate website URL: {candidate_url}"),
            )

        if cls.category in ("SOCIAL", "MARKETPLACE"):
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.NO_WEBSITE_FOUND,
                reason="SOCIAL_OR_MARKETPLACE_ONLY",
                final_url=cls.url,
                normalized_domain=cls.domain,
                snippet=_shorten(f"{cls.platform_label or 'Social platform'} profile link only: {candidate_url}"),
            )

        try:
            probe = self.http.probe(cls.url, method="GET")
        except SsrfError as exc:
            is_dns = exc.reason in ("DNS_FAILURE", "NO_ADDRESSES")
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.NO_WEBSITE_FOUND if is_dns else WebsiteStatus.UNKNOWN,
                reason="DNS_NOT_FOUND" if is_dns else ("INVALID_URL" if exc.reason in ("INVALID_URL", "UNSUPPORTED_PROTOCOL") else "SSRF_BLOCKED"),
                final_url=cls.url,
                normalized_domain=cls.domain,
                snippet=_shorten(str(exc)),
                error=str(exc),
            )
        except Exception as exc:
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="PROBE_ERROR",
                final_url=cls.url,
                normalized_domain=cls.domain,
                snippet=_shorten(str(exc)),
                error=str(exc),
            )

        if probe.outcome in ("TIMEOUT", "NETWORK_ERROR", "TOO_MANY_REDIRECTS"):
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason=probe.outcome,
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                snippet=_shorten(probe.error or f"{probe.outcome} while checking {probe.final_url}"),
                error=probe.error,
            )

        body = probe.body or ""
        plain = _to_plain_text(body)
        parked = find_parked_domain_keyword(plain)
        if parked:
            kw, idx = parked
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.NO_WEBSITE_FOUND,
                reason="PARKED_DOMAIN",
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                http_status=probe.status,
                title=extract_html_title(body),
                snippet=_shorten(plain[max(0, idx - 60) : idx + len(kw) + 100]),
            )

        if probe.status is None or probe.status < 200 or probe.status >= 400:
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="HTTP_ERROR",
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                http_status=probe.status,
                snippet=_shorten(f"Website responded with HTTP {probe.status}"),
            )

        if not _is_html_probe(probe):
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="NON_HTML_RESPONSE",
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                http_status=probe.status,
                snippet=_shorten(f"Non-HTML content type: {probe.content_type}"),
            )

        title = extract_html_title(body)
        if not title:
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="MISSING_TITLE",
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                http_status=probe.status,
                snippet="HTML response missing non-empty <title>",
            )

        meta = extract_html_meta_contents(body)
        identity = match_business_identity(business_name, title, meta)
        snippet = _shorten(" — ".join(x for x in [title, meta[0] if meta else ""] if x))
        if not identity.matches:
            return WebsiteCandidateCheck(
                candidate_url=candidate_url,
                status=WebsiteStatus.UNKNOWN,
                reason="IDENTITY_MISMATCH",
                final_url=probe.final_url,
                normalized_domain=cls.domain,
                http_status=probe.status,
                title=title,
                snippet=snippet,
            )

        final_domain = self.classifier.classify(probe.final_url).domain or cls.domain
        return WebsiteCandidateCheck(
            candidate_url=candidate_url,
            status=WebsiteStatus.HAS_WEBSITE,
            reason="VERIFIED_BRANDED_SITE",
            final_url=probe.final_url,
            normalized_domain=final_domain,
            http_status=probe.status,
            title=title,
            snippet=snippet,
        )

    @staticmethod
    def _aggregate(
        business_name: str, candidates: list[WebsiteCandidateCheck], checked_at: datetime
    ) -> WebsiteCheckResult:
        verified = next((c for c in candidates if c.status == WebsiteStatus.HAS_WEBSITE), None)
        if verified:
            return WebsiteCheckResult(
                business_name=business_name,
                status=WebsiteStatus.HAS_WEBSITE,
                reason=verified.reason,
                website_url=verified.final_url,
                normalized_domain=verified.normalized_domain,
                checked_at=checked_at,
                evidence_snippet=verified.snippet,
                evidence_url=verified.final_url,
                candidates=candidates,
            )

        unknown = next((c for c in candidates if c.status == WebsiteStatus.UNKNOWN), None)
        if unknown:
            return WebsiteCheckResult(
                business_name=business_name,
                status=WebsiteStatus.UNKNOWN,
                reason=unknown.reason,
                website_url=None,
                normalized_domain=None,
                checked_at=checked_at,
                evidence_snippet=unknown.snippet,
                evidence_url=unknown.final_url or unknown.candidate_url,
                candidates=candidates,
            )

        primary = candidates[0]
        return WebsiteCheckResult(
            business_name=business_name,
            status=WebsiteStatus.NO_WEBSITE_FOUND,
            reason=primary.reason,
            website_url=None,
            normalized_domain=None,
            checked_at=checked_at,
            evidence_snippet=primary.snippet,
            evidence_url=primary.final_url or primary.candidate_url,
            candidates=candidates,
        )
