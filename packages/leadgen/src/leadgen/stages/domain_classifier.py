"""Social media and marketplace domain classifier."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlparse

from ..text_utils import extract_facebook_page_identifier, normalize_domain

DomainCategory = Literal["SOCIAL", "MARKETPLACE", "WEBSITE", "INVALID"]

_SOCIAL_PLATFORMS: dict[str, tuple[str, str]] = {
    "facebook.com": ("facebook", "Facebook"),
    "fb.com": ("facebook", "Facebook"),
    "fb.me": ("facebook", "Facebook"),
    "instagram.com": ("instagram", "Instagram"),
    "tiktok.com": ("tiktok", "TikTok"),
    "youtube.com": ("youtube", "YouTube"),
    "youtu.be": ("youtube", "YouTube"),
    "linkedin.com": ("linkedin", "LinkedIn"),
    "twitter.com": ("twitter", "X / Twitter"),
    "x.com": ("twitter", "X / Twitter"),
    "linktr.ee": ("linktree", "Linktree"),
    "wa.me": ("whatsapp", "WhatsApp"),
    "whatsapp.com": ("whatsapp", "WhatsApp"),
}

_MARKETPLACES: dict[str, tuple[str, str]] = {
    "daraz.com.bd": ("daraz", "Daraz"),
    "daraz.com": ("daraz", "Daraz"),
    "bikroy.com": ("bikroy", "Bikroy"),
    "chaldal.com": ("chaldal", "Chaldal"),
    "othoba.com": ("othoba", "Othoba"),
    "ajkerdeal.com": ("ajkerdeal", "AjkerDeal"),
    "foodpanda.com.bd": ("foodpanda", "Foodpanda"),
}


@dataclass
class DomainClassification:
    category: DomainCategory
    url: str | None
    domain: str | None
    platform: str | None = None
    platform_label: str | None = None
    profile_identifier: str | None = None


class DomainClassifierService:
    def classify(self, raw_url: str | None) -> DomainClassification:
        if not raw_url or not isinstance(raw_url, str) or not raw_url.strip():
            return DomainClassification(category="INVALID", url=None, domain=None)

        trimmed = raw_url.strip()
        candidate = (
            f"https:{trimmed}"
            if trimmed.startswith("//")
            else trimmed
            if "://" in trimmed
            else f"https://{trimmed}"
        )
        try:
            parsed = urlparse(candidate)
        except ValueError:
            return DomainClassification(category="INVALID", url=None, domain=None)

        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return DomainClassification(category="INVALID", url=None, domain=None)

        domain = normalize_domain(parsed.hostname)
        if not domain or "." not in domain:
            return DomainClassification(category="INVALID", url=None, domain=None)

        for host, (slug, label) in _SOCIAL_PLATFORMS.items():
            if domain == host or domain.endswith(f".{host}"):
                pid = extract_facebook_page_identifier(candidate) if slug == "facebook" else None
                return DomainClassification(
                    category="SOCIAL",
                    url=parsed.geturl(),
                    domain=domain,
                    platform=slug,
                    platform_label=label,
                    profile_identifier=pid,
                )

        for host, (slug, label) in _MARKETPLACES.items():
            if domain == host or domain.endswith(f".{host}"):
                return DomainClassification(
                    category="MARKETPLACE",
                    url=parsed.geturl(),
                    domain=domain,
                    platform=slug,
                    platform_label=label,
                )

        return DomainClassification(
            category="WEBSITE",
            url=parsed.geturl(),
            domain=domain,
        )
