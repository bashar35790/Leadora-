"""Overture Maps Places adapter (ported from lead-generation).

Free, open POI data published as Parquet on S3 by the Overture Maps Foundation
(https://overturemaps.org). No API key, no billing. Queried with DuckDB, which
downloads only the row groups that match the bounding box.
"""
from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import datetime, timezone
from urllib.parse import urlparse

import duckdb
import httpx

from ..config import DHAKA_AREA_LABELS, OvertureConfig
from ..models import DiscoveredBusiness, DiscoverySearchInput, DiscoverySearchResult
from ..themes import match_theme_for_category

STAC_URL = "https://stac.overturemaps.org/catalog.json"
S3_PATH = "s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*.parquet"
RELEASE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\.\d+$")

NON_SITE_DOMAINS = (
    "facebook.com", "instagram.com", "tiktok.com", "youtube.com", "linkedin.com",
    "twitter.com", "x.com", "daraz", "bikroy", "linktr.ee", "wa.me", "whatsapp.com",
)

_SYNONYMS = {"shop": "store", "shoppe": "store", "outlet": "store", "mart": "store"}
_GENERIC = {"store", "shopping", "market"}


def resolve_release(release: str, client: httpx.Client | None = None) -> str:
    """Return a concrete Overture release, resolving 'latest' via the STAC catalog."""
    if release and release != "latest":
        if not RELEASE_RE.match(release):
            raise ValueError(f"Invalid Overture release {release!r}; expected e.g. 2026-11-18.0")
        return release
    if client is None:
        with httpx.Client(timeout=30) as c:
            resp = c.get(STAC_URL)
    else:
        resp = client.get(STAC_URL)
    resp.raise_for_status()
    latest = str(resp.json()["latest"])
    if not RELEASE_RE.match(latest):
        raise ValueError(f"Unexpected Overture release from STAC: {latest!r}")
    return latest


def _tokens(text: str) -> set[str]:
    text = text.lower().replace("&", " and ")
    text = re.sub(r"['\u2019]s\b", "", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    tokens: set[str] = set()
    for token in text.split():
        if not token:
            continue
        token = _SYNONYMS.get(token, token)
        if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
            token = token[:-1]
        tokens.add(token)
    return tokens


def match_category(
    primary: str | None,
    hierarchy: list[str] | None,
    category_items: list[tuple[str | None, str]],
) -> tuple[str | None, str] | None:
    """Match an Overture category against configured (theme, category) pairs."""
    place: set[str] = set()
    for value in [primary, *(hierarchy or [])]:
        if value:
            place |= _tokens(value)
    if not place:
        return None
    for theme, category in category_items:
        want = _tokens(category)
        if not want:
            continue
        if want <= place:
            return theme, category
        if place <= want and place - _GENERIC:
            return theme, category
    return None


def classify_urls(urls: list[str] | None) -> tuple[bool, str | None, str | None]:
    """Return (has_own_website, first_own_website, facebook_url) from Overture websites + socials."""
    has_site = False
    site_url: str | None = None
    fb_url: str | None = None
    for url in urls or []:
        if not url:
            continue
        host = urlparse(url).netloc.lower()
        if host == "facebook.com" or host.endswith(".facebook.com"):
            fb_url = fb_url or url
        elif any(domain in host for domain in NON_SITE_DOMAINS):
            continue
        else:
            has_site = True
            site_url = site_url or url
    return has_site, site_url, fb_url


def format_address(addresses: list[dict] | None) -> str | None:
    if not addresses:
        return None
    a = addresses[0] or {}
    parts = [a.get("freeform"), a.get("locality"), a.get("region")]
    text = ", ".join(str(p) for p in parts if p)
    return text or None


def pick_area(addresses: list[dict] | None, labels: list[str], city: str) -> str:
    text = " ".join(
        str(v).lower()
        for a in (addresses or [])
        for v in ((a or {}).get("freeform"), (a or {}).get("locality"))
        if v
    )
    for area in sorted(labels, key=len, reverse=True):
        if re.search(rf"\b{re.escape(area.lower())}\b", text):
            return area
    if addresses:
        locality = str((addresses[0] or {}).get("locality") or "")
        if locality and locality.lower() not in {"ঢাকা", "dhaka", "ঢাকা মহানগর"}:
            return locality
    return city


def maps_url(lat: float | None, lon: float | None) -> str | None:
    if lat is None or lon is None:
        return None
    return f"https://www.google.com/maps/search/?api=1&query={lat:.6f},{lon:.6f}"


def row_to_business(
    row: dict,
    category_items: list[tuple[str | None, str]],
    *,
    area_labels: list[str] | None = None,
    city: str = "Dhaka",
) -> DiscoveredBusiness | None:
    """Map one Overture place row to a DiscoveredBusiness, or None if no category matches."""
    name = (row.get("name") or "").strip()
    if not name:
        return None
    match = match_category(row.get("category"), row.get("hierarchy"), category_items)
    if match is None:
        return None
    theme, category = match
    addresses = row.get("addresses")
    phones = row.get("phones") or []
    has_site, site_url, fb_url = classify_urls(
        list(row.get("websites") or []) + list(row.get("socials") or [])
    )
    lat = row.get("lat")
    lon = row.get("lon")
    area = pick_area(addresses, area_labels or DHAKA_AREA_LABELS, city)
    addr = format_address(addresses)
    return DiscoveredBusiness(
        provider="OVERTURE",
        external_id=str(row["id"]),
        business_name=name,
        category=category,
        location=f"{area}, {city}" if area.lower() != city.lower() else city,
        address=addr,
        city=city,
        latitude=float(lat) if lat is not None else None,
        longitude=float(lon) if lon is not None else None,
        website_url=site_url,
        facebook_url=fb_url,
        phone=phones[0] if phones else None,
        maps_url=maps_url(lat, lon),
        theme=theme or match_theme_for_category(category),
        track="A",
        has_website_listed=has_site,
        business_status=(
            "CLOSED_PERMANENTLY"
            if row.get("operating_status") == "permanently_closed"
            else None
        ),
        source_url="https://overturemaps.org",
        metadata={
            "provider": "OVERTURE",
            "externalId": str(row["id"]),
            "overtureCategory": row.get("category"),
            "theme": theme or match_theme_for_category(category),
        },
    )


def iter_places(
    bbox: tuple[float, float, float, float],
    release: str,
    limit: int | None = None,
    con: duckdb.DuckDBPyConnection | None = None,
) -> Iterator[dict]:
    """Yield Overture place rows inside bbox (min_lon, min_lat, max_lon, max_lat)."""
    con = con or duckdb.connect()
    con.execute("INSTALL httpfs")
    con.execute("LOAD httpfs")
    con.execute("SET s3_region='us-west-2'")
    xmin, ymin, xmax, ymax = bbox
    sql = f"""
        SELECT id,
               names.primary AS name,
               taxonomy.primary AS category,
               taxonomy.hierarchy AS hierarchy,
               phones, websites, socials, addresses, operating_status,
               bbox.ymin AS lat, bbox.xmin AS lon
        FROM read_parquet('{S3_PATH.format(release=release)}')
        WHERE bbox.xmin BETWEEN ? AND ?
          AND bbox.ymin BETWEEN ? AND ?
    """
    params: list = [xmin, xmax, ymin, ymax]
    if limit:
        sql += " LIMIT ?"
        params.append(limit)
    result = con.execute(sql, params)
    columns = [d[0] for d in result.description]
    while True:
        rows = result.fetchmany(1000)
        if not rows:
            break
        for row in rows:
            yield dict(zip(columns, row))


class OvertureDiscoveryProvider:
    """DiscoveryProvider wrapping Overture Maps S3 Parquet queries."""

    name = "OVERTURE"
    manages_quota = False

    def __init__(self, config: OvertureConfig | None = None, release: str = "latest") -> None:
        self.config = config or OvertureConfig(release=release)

    def search(self, query: DiscoverySearchInput) -> DiscoverySearchResult:
        resolved = resolve_release(self.config.release)
        theme = match_theme_for_category(query.category)
        category_items = [(theme, query.category)]
        businesses: list[DiscoveredBusiness] = []
        city = query.location.split(",")[-1].strip() or "Dhaka"
        for row in iter_places(self.config.bbox, resolved):
            item = row_to_business(
                row,
                category_items,
                area_labels=self.config.area_labels,
                city=city,
            )
            if item is None or item.is_closed:
                continue
            businesses.append(item)
            if len(businesses) >= query.limit:
                break
        return DiscoverySearchResult(
            provider=self.name,
            businesses=businesses,
            fetched_at=datetime.now(timezone.utc),
            metadata={"provider": self.name, "release": resolved},
        )
