"""Unicode NFC Bangla/English text normalization, similarity, Facebook URL canonicalizer, and Haversine distance."""
from __future__ import annotations

import math
import re
import unicodedata
from urllib.parse import parse_qs, unquote, urlparse

from .phone import convert_bengali_digits_to_ascii

FACEBOOK_CANONICAL_ORIGIN = "https://facebook.com"

FACEBOOK_HOSTS = frozenset({
    "facebook.com",
    "www.facebook.com",
    "m.facebook.com",
    "web.facebook.com",
    "business.facebook.com",
    "touch.facebook.com",
    "mbasic.facebook.com",
    "free.facebook.com",
    "fb.com",
    "www.fb.com",
    "m.fb.com",
    "fb.me",
    "www.fb.me",
})

_RESERVED_FB_SEGMENTS = frozenset({
    "about", "ads", "bookmarks", "business", "checkpoint", "connect", "developers",
    "dialog", "events", "friends", "fundraisers", "gaming", "groups", "hashtag",
    "help", "home.php", "index.php", "legal", "live", "login", "login.php",
    "marketplace", "media", "memories", "messages", "notes", "notifications",
    "oauth", "permalink.php", "photo", "photo.php", "plugins", "policies",
    "privacy", "questions", "r.php", "recover", "reel", "reels", "saved",
    "search", "settings", "share", "share.php", "sharer", "sharer.php",
    "stories", "story.php", "terms", "video.php", "watch",
})

_PAGE_PREFIXES = frozenset({"pages", "people", "pg"})
_IDENTIFIER_RE = re.compile(r"^[a-z0-9._-]+$", re.IGNORECASE)
_EARTH_RADIUS_METERS = 6_371_000.0


def normalize_business_name(name: str | None) -> str:
    """Unicode NFC normalizer retaining English and Bengali letters/marks/numbers."""
    if not name or not isinstance(name, str):
        return ""

    text = convert_bengali_digits_to_ascii(name)
    text = unicodedata.normalize("NFC", text).lower()
    text = re.sub(r"[\u200B\uFEFF]", "", text)

    # Strip Unicode punctuation (P*) and symbols (S*), replacing with space
    cleaned_chars: list[str] = []
    for ch in text:
        cat = unicodedata.category(ch)
        if cat.startswith(("P", "S")):
            cleaned_chars.append(" ")
        else:
            cleaned_chars.append(ch)
    return re.sub(r"\s+", " ", "".join(cleaned_chars)).strip()


def levenshtein_distance(a: str, b: str) -> int:
    an, bn = len(a), len(b)
    if an == 0:
        return bn
    if bn == 0:
        return an

    prev = list(range(bn + 1))
    for i in range(1, an + 1):
        curr = [i]
        for j in range(1, bn + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            curr.append(min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[bn]


def calculate_string_similarity(a: str | None, b: str | None) -> float:
    norm_a = normalize_business_name(a)
    norm_b = normalize_business_name(b)

    if norm_a == norm_b:
        return 1.0 if norm_a else 0.0
    if not norm_a or not norm_b:
        return 0.0

    dist = levenshtein_distance(norm_a, norm_b)
    max_len = max(len(norm_a), len(norm_b))
    return max(0.0, 1.0 - dist / max_len)


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters between two WGS84 coordinates."""
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return _EARTH_RADIUS_METERS * c


def is_facebook_host(hostname: str | None) -> bool:
    if not hostname:
        return False
    return hostname.strip().lower().rstrip(".") in FACEBOOK_HOSTS


def _normalize_fb_identifier(value: str | None) -> str | None:
    if not value:
        return None
    decoded = unquote(value).strip()
    if not decoded or re.fullmatch(r"\.+", decoded) or not _IDENTIFIER_RE.match(decoded):
        return None
    return decoded.lower()


def extract_facebook_page_identifier(raw_url: str | None) -> str | None:
    """Extract stable Facebook username slug or numeric ID, or None if invalid/reserved."""
    if not raw_url or not isinstance(raw_url, str):
        return None

    trimmed = raw_url.strip()
    if not trimmed:
        return None

    if trimmed.startswith("//"):
        candidate = f"https:{trimmed}"
    elif re.match(r"^[a-z][a-z0-9+.-]*://", trimmed, re.IGNORECASE):
        candidate = trimmed
    else:
        candidate = f"https://{trimmed}"

    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None

    if parsed.scheme not in ("http", "https") or not is_facebook_host(parsed.hostname):
        return None

    segments = [unquote(seg) for seg in parsed.path.split("/") if seg]
    if not segments:
        return None

    first = segments[0].lower()
    if first == "profile.php":
        qs = parse_qs(parsed.query)
        ids = qs.get("id")
        return _normalize_fb_identifier(ids[0]) if ids else None

    if first in _RESERVED_FB_SEGMENTS:
        return None

    if first in _PAGE_PREFIXES:
        for seg in reversed(segments):
            if seg.isdigit():
                return _normalize_fb_identifier(seg)
        return _normalize_fb_identifier(segments[1] if len(segments) > 1 else None)

    return _normalize_fb_identifier(segments[0])


def canonicalize_facebook_url(raw_url: str | None) -> str | None:
    """Normalize supported Facebook URLs to https://facebook.com/<slug-or-id>."""
    identifier = extract_facebook_page_identifier(raw_url)
    if not identifier:
        return None
    return f"{FACEBOOK_CANONICAL_ORIGIN}/{identifier}"


def normalize_domain(value: str | None) -> str | None:
    """Normalize a URL or hostname into a naked domain (no www., no trailing dot)."""
    if not value or not isinstance(value, str):
        return None
    host = value.strip().lower()
    if not host:
        return None
    candidate = host if "://" in host else f"https://{host}"
    try:
        parsed = urlparse(candidate)
        hostname = (parsed.hostname or "").lower()
    except ValueError:
        hostname = host.split("/")[0].split("?")[0].split("#")[0]
    normalized = re.sub(r"^www\.", "", hostname).rstrip(".")
    return normalized or None
