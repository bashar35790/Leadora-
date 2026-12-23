"""Domain enums, constants, and Pydantic v2 models for DokanMela Lead Finder."""
from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field, HttpUrl, field_validator, model_validator


class Role(str, Enum):
    ADMIN = "ADMIN"
    MEMBER = "MEMBER"


class LeadStatus(str, Enum):
    NEW = "NEW"
    REVIEWED = "REVIEWED"
    CONTACTED = "CONTACTED"
    INTERESTED = "INTERESTED"
    NOT_INTERESTED = "NOT_INTERESTED"
    CONVERTED = "CONVERTED"
    REJECTED = "REJECTED"


class WebsiteStatus(str, Enum):
    HAS_WEBSITE = "HAS_WEBSITE"
    NO_WEBSITE_FOUND = "NO_WEBSITE_FOUND"
    UNKNOWN = "UNKNOWN"


class QualificationStatus(str, Enum):
    PENDING = "PENDING"
    QUALIFIED = "QUALIFIED"
    FAILED = "FAILED"


class VerificationStatus(str, Enum):
    VERIFIED = "VERIFIED"
    UNVERIFIED = "UNVERIFIED"
    NOT_FOUND = "NOT_FOUND"
    INVALID = "INVALID"


class ContactType(str, Enum):
    PHONE = "PHONE"
    EMAIL = "EMAIL"
    WHATSAPP = "WHATSAPP"
    CONTACT_PAGE = "CONTACT_PAGE"


class JobType(str, Enum):
    DISCOVER_BUSINESSES = "DISCOVER_BUSINESSES"
    SEARCH_FACEBOOK_PAGES = "SEARCH_FACEBOOK_PAGES"
    CHECK_WEBSITES = "CHECK_WEBSITES"
    EXTRACT_CONTACTS = "EXTRACT_CONTACTS"
    QUALIFY_LEADS = "QUALIFY_LEADS"
    EXPORT_TO_GOOGLE_SHEETS = "EXPORT_TO_GOOGLE_SHEETS"


class JobStatus(str, Enum):
    PENDING = "PENDING"
    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    PARTIAL = "PARTIAL"


class JobStage(str, Enum):
    QUEUED = "QUEUED"
    DISCOVERING = "DISCOVERING"
    VERIFYING = "VERIFYING"
    EXTRACTING = "EXTRACTING"
    QUALIFYING = "QUALIFYING"
    EXPORTING = "EXPORTING"
    DONE = "DONE"


# ---------------------------------------------------------------------------
# Constants (matching packages/shared)
# ---------------------------------------------------------------------------

PARKED_DOMAIN_KEYWORDS: tuple[str, ...] = (
    "domain for sale",
    "buy this domain",
    "parked domain",
    "this domain is for sale",
    "account suspended",
    "website under construction",
    "renew your domain",
    "cgi-sys/defaultwebpage.cgi",
    "domain parked",
    "inquire about this domain",
    "domain has expired",
    "is parked free",
    "godaddy",
    "namecheap parking",
    "dan.com",
    "sedo parking",
    "hugedomains",
)

OSM_ATTRIBUTION_TEXT = "© OpenStreetMap contributors"
OSM_ATTRIBUTION_URL = "https://www.openstreetmap.org/copyright"
OSM_SUPPORTED_SHOP_TAGS: tuple[str, ...] = (
    "clothes", "boutique", "cosmetics", "shoes", "gift",
    "jewelry", "bag", "fabric", "beauty", "perfumery",
)
OSM_CATEGORY_SHOP_TAGS: dict[str, tuple[str, ...]] = {
    "clothing": ("clothes", "boutique", "fabric"),
    "fashion": ("clothes", "boutique"),
    "boutique": ("boutique", "clothes"),
    "cosmetics": ("cosmetics", "beauty", "perfumery"),
    "beauty": ("beauty", "cosmetics"),
    "shoes": ("shoes",),
    "footwear": ("shoes",),
    "gift": ("gift",),
    "jewelry": ("jewelry",),
    "jewellery": ("jewelry",),
    "bags": ("bag",),
}
OSM_FUZZY_MATCH_DISTANCE_METERS = 150.0
OSM_FUZZY_MATCH_THRESHOLD = 0.88

MAX_AI_SUMMARY_CHARS = 2000
MAX_AI_PITCH_CHARS = 2000
MAX_AI_OUTREACH_CHARS = 1000
MAX_AI_SNIPPET_CHARS = 500
MAX_AI_PRODUCTS = 20
MAX_AI_PRODUCT_CHARS = 120

OutreachLanguage = Literal["bn", "en"]


# ---------------------------------------------------------------------------
# Discovery & Pipeline Contracts (following lead-generation's Lead shape)
# ---------------------------------------------------------------------------

class DiscoveredBusiness(BaseModel):
    """Common shape returned by every discovery adapter (Overture, OSM, Brave, Places, Mock)."""

    provider: str
    external_id: str | None = None
    osm_id: str | None = None
    google_place_id: str | None = None
    business_name: str
    category: str
    location: str
    address: str | None = None
    city: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    website_url: str | None = None
    facebook_url: str | None = None
    facebook_page_id: str | None = None
    phone: str | None = None
    email: str | None = None
    maps_url: str | None = None
    theme: str | None = None
    track: Literal["A", "B"] = "A"
    has_website_listed: bool = False
    business_status: str | None = None
    source_url: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)

    @property
    def is_closed(self) -> bool:
        return self.business_status in {"CLOSED_PERMANENTLY", "CLOSED_TEMPORARILY"}


class DiscoverySearchInput(BaseModel):
    category: str
    location: str
    keywords: list[str] = Field(default_factory=list)
    limit: int = 50


class DiscoverySearchResult(BaseModel):
    provider: str
    businesses: list[DiscoveredBusiness] = Field(default_factory=list)
    fetched_at: datetime
    metadata: dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# AI Qualification Contracts
# ---------------------------------------------------------------------------

class QualificationSnippet(BaseModel):
    source: str
    text: str
    source_url: str | None = None


class QualificationInput(BaseModel):
    """Privacy-safe input containing only public business evidence."""

    business_name: str
    category: str
    location: str
    city: str | None = None
    public_snippets: list[QualificationSnippet] = Field(default_factory=list)
    source_urls: list[str] = Field(default_factory=list)
    public_phone: str | None = None
    public_email: str | None = None
    outreach_language: OutreachLanguage = "bn"


def _empty_to_none(v: Any) -> str | None:
    if isinstance(v, str):
        stripped = v.strip()
        return stripped or None
    return v


class QualificationJson(BaseModel):
    """Single shared schema enforced across every AI qualification provider."""

    businessSummary: str = Field(min_length=1, max_length=MAX_AI_SUMMARY_CHARS)
    identifiedProducts: list[str] = Field(default_factory=list, max_length=MAX_AI_PRODUCTS)
    hasProductShowcase: bool
    productEvidenceSnippet: str | None = Field(default=None, max_length=MAX_AI_SNIPPET_CHARS)
    productEvidenceUrl: str | None = Field(default=None, max_length=2048)
    hasOnlineOrdering: bool
    orderingEvidenceSnippet: str | None = Field(default=None, max_length=MAX_AI_SNIPPET_CHARS)
    orderingEvidenceUrl: str | None = Field(default=None, max_length=2048)
    dokanMelaFitPitch: str = Field(min_length=1, max_length=MAX_AI_PITCH_CHARS)
    recommendedOutreach: str = Field(min_length=1, max_length=MAX_AI_OUTREACH_CHARS)
    outreachLanguage: OutreachLanguage

    @field_validator("businessSummary", "dokanMelaFitPitch", "recommendedOutreach", mode="before")
    @classmethod
    def _strip_required(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v

    @field_validator(
        "productEvidenceSnippet",
        "productEvidenceUrl",
        "orderingEvidenceSnippet",
        "orderingEvidenceUrl",
        mode="before",
    )
    @classmethod
    def _clean_nullable(cls, v: Any) -> str | None:
        return _empty_to_none(v)

    @field_validator("productEvidenceUrl", "orderingEvidenceUrl")
    @classmethod
    def _validate_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        HttpUrl(v)
        return v

    @field_validator("identifiedProducts", mode="before")
    @classmethod
    def _clean_products(cls, v: Any) -> list[str]:
        if not isinstance(v, list):
            return []
        cleaned = [str(item).strip()[:MAX_AI_PRODUCT_CHARS] for item in v if str(item).strip()]
        return cleaned[:MAX_AI_PRODUCTS]

    @model_validator(mode="after")
    def _check_evidence_consistency(self) -> "QualificationJson":
        if self.hasProductShowcase and not self.productEvidenceSnippet:
            raise ValueError("productEvidenceSnippet is required when hasProductShowcase is true")
        if not self.hasProductShowcase and self.productEvidenceSnippet:
            raise ValueError("productEvidenceSnippet must be null when hasProductShowcase is false")
        if self.hasOnlineOrdering and not self.orderingEvidenceSnippet:
            raise ValueError("orderingEvidenceSnippet is required when hasOnlineOrdering is true")
        if not self.hasOnlineOrdering and self.orderingEvidenceSnippet:
            raise ValueError("orderingEvidenceSnippet must be null when hasOnlineOrdering is false")
        return self


class QualificationProviderOutput(QualificationJson):
    providerName: str
    modelName: str | None = None
    rawModelResponse: dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Scoring Contracts
# ---------------------------------------------------------------------------

class LeadScoreBreakdown(BaseModel):
    activeFacebookScore: int = 0
    noWebsiteScore: int = 0
    phoneAvailableScore: int = 0
    emailAvailableScore: int = 0
    productActivityScore: int = 0
    onlineOrderingScore: int = 0
    totalScore: int = 0
