"""Deterministic qualification pre-filter, privacy-safe evidence builder, and AI qualification service."""
from __future__ import annotations

import hashlib
import json
import logging
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..adapters.ai.base import AiProviderError, AiQualificationProvider
from ..adapters.ai.chain import AiProviderChain
from ..budget import ProviderQuota
from ..config import EnvSettings, get_settings
from ..db import AiQualification, Lead, new_uuid
from ..models import (
    ContactType,
    OutreachLanguage,
    QualificationInput,
    QualificationSnippet,
    QualificationStatus,
    VerificationStatus,
)

logger = logging.getLogger(__name__)

_NON_PUBLIC_METADATA_KEYS = frozenset({
    "id", "externalId", "placeId", "googlePlaceId", "provider", "sourceUrl",
    "url", "websiteUri", "link", "ttlDays", "collectedAt", "refreshAfter",
    "checkedAt", "fetchedAt", "status", "errorCode", "configured",
    "verificationStatus", "isVerified", "userId", "requestedBy",
    "internalNotes", "notes", "activity", "latitude", "longitude",
    "osmId", "osmType",
})


class QualificationPreFilterError(Exception):
    retryable = False
    non_retryable = True

    def __init__(self, message: str, reasons: list[str]) -> None:
        super().__init__(message)
        self.reasons = reasons


class QualificationBadRequestError(Exception):
    retryable = False
    non_retryable = True

    def __init__(self, message: str, provider_name: str | None = None) -> None:
        super().__init__(message)
        self.provider_name = provider_name


class QualificationRetryableError(Exception):
    retryable = True
    non_retryable = False


def evaluate_qualification_pre_filter(
    *,
    facebook_url: str | None,
    website_status: str | None,
    has_public_phone: bool,
) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    if not (facebook_url or "").strip():
        reasons.append("MISSING_FACEBOOK_URL")
    if (website_status or "").strip().upper() == "HAS_WEBSITE":
        reasons.append("HAS_WEBSITE")
    if not has_public_phone:
        reasons.append("MISSING_PUBLIC_PHONE")
    return len(reasons) == 0, reasons


def collect_public_metadata_text(value: Any, depth: int = 0, seen: set[str] | None = None) -> list[str]:
    if seen is None:
        seen = set()
    if depth > 3 or len(seen) > 200:
        return []
    if isinstance(value, str):
        text = re.sub(r"\s+", " ", value).strip()
        if not text or re.match(r"^https?://", text, re.IGNORECASE) or text in seen:
            return []
        seen.add(text)
        return [text[:1500]]
    if isinstance(value, (int, float, bool)) or value is None:
        return []
    if isinstance(value, list):
        out: list[str] = []
        for entry in value:
            out.extend(collect_public_metadata_text(entry, depth + 1, seen))
        return out
    if isinstance(value, dict):
        out = []
        for k, v in value.items():
            if k not in _NON_PUBLIC_METADATA_KEYS:
                out.extend(collect_public_metadata_text(v, depth + 1, seen))
        return out
    return []


def build_privacy_safe_qualification_input(
    lead: Lead, outreach_language: OutreachLanguage
) -> QualificationInput:
    """Build qualification input containing ONLY public business evidence."""
    public_snippets: list[QualificationSnippet] = []
    source_urls: list[str] = []
    seen_urls: set[str] = set()

    def add_url(val: str | None) -> None:
        u = (val or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            source_urls.append(u)

    add_url(lead.facebookUrl)
    add_url(lead.websiteUrl)
    if lead.facebookPageId and lead.facebookPageId.strip():
        add_url(f"https://facebook.com/{lead.facebookPageId.strip()}")

    for src in lead.sources or []:
        add_url(src.sourceUrl)
        texts = collect_public_metadata_text(src.metadata_)
        if texts:
            u = (src.sourceUrl or "").strip() or None
            is_fb = bool(
                re.search(r"FACEBOOK|META", src.provider or "", re.IGNORECASE)
                or (u and re.search(r"(?:^|\.)(?:facebook|fb)\.com", u, re.IGNORECASE))
            )
            public_snippets.append(
                QualificationSnippet(
                    source="FACEBOOK" if is_fb else (src.provider or "PUBLIC"),
                    text=" ".join(texts),
                    source_url=u,
                )
            )

    valid_contacts = [
        c for c in (lead.contacts or []) if c.verificationStatus != VerificationStatus.INVALID
    ]
    phone_cand = lead.normalizedPhone or next(
        (c.value for c in valid_contacts if c.type in (ContactType.PHONE, ContactType.WHATSAPP)),
        None,
    )
    email_cand = next(
        (c.value for c in valid_contacts if c.type == ContactType.EMAIL),
        None,
    )

    return QualificationInput(
        business_name=(lead.businessName or "").strip(),
        category=(lead.category or "").strip(),
        location=(lead.location or "").strip(),
        city=(lead.city or "").strip() or None,
        public_snippets=public_snippets,
        source_urls=source_urls,
        public_phone=(phone_cand or "").strip() or None,
        public_email=(email_cand or "").strip() or None,
        outreach_language=outreach_language,
    )


def compute_qualification_evidence_hash(input_data: QualificationInput) -> str:
    canonical = {
        "businessName": input_data.business_name.strip(),
        "category": input_data.category.strip(),
        "location": input_data.location.strip(),
        "city": (input_data.city or "").strip() or None,
        "publicSnippets": [
            {
                "source": s.source.strip(),
                "text": s.text.strip(),
                "sourceUrl": (s.source_url or "").strip(),
            }
            for s in input_data.public_snippets
        ],
        "sourceUrls": sorted({u.strip() for u in input_data.source_urls if u.strip()}),
        "publicPhone": (input_data.public_phone or "").strip() or None,
        "publicEmail": (input_data.public_email or "").strip() or None,
    }
    encoded = json.dumps(canonical, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


@dataclass
class QualificationOutcome:
    qualification: AiQualification
    evidence_hash: str
    skipped: bool
    provider_name: str | None = None
    model_name: str | None = None


class AiLeadQualificationService:
    def __init__(
        self,
        session: Session,
        *,
        providers: list[AiQualificationProvider] | None = None,
        chain: AiProviderChain | None = None,
        quota: ProviderQuota | None = None,
        settings: EnvSettings | None = None,
    ) -> None:
        self.session = session
        self.settings = settings or get_settings()
        self.quota = quota if quota is not None else ProviderQuota(session=session, settings=self.settings)
        self.chain = chain or AiProviderChain(
            providers=providers,
            quota=self.quota,
            settings=self.settings,
        )

    def qualify_lead(
        self,
        *,
        lead: Lead,
        outreach_language: OutreachLanguage = "bn",
        force: bool = False,
        now: datetime | None = None,
    ) -> QualificationOutcome:
        dt = now or datetime.now(timezone.utc)
        q_input = build_privacy_safe_qualification_input(lead, outreach_language)
        has_phone = bool(q_input.public_phone)
        ws_val = lead.websiteStatus.value if hasattr(lead.websiteStatus, "value") else str(lead.websiteStatus)

        eligible, reasons = evaluate_qualification_pre_filter(
            facebook_url=lead.facebookUrl,
            website_status=ws_val,
            has_public_phone=has_phone,
        )
        if not eligible:
            lead.qualificationStatus = QualificationStatus.FAILED
            self.session.flush()
            raise QualificationPreFilterError(
                f"Lead {lead.id} rejected by deterministic pre-filter: {', '.join(reasons)}",
                reasons,
            )

        evidence_hash = compute_qualification_evidence_hash(q_input)
        existing = self.session.scalar(
            select(AiQualification).where(AiQualification.leadId == lead.id)
        )
        if (
            not force
            and existing is not None
            and existing.evidenceHash == evidence_hash
            and existing.outreachLanguage == outreach_language
        ):
            lead.qualificationStatus = QualificationStatus.QUALIFIED
            self.session.flush()
            return QualificationOutcome(
                qualification=existing,
                evidence_hash=evidence_hash,
                skipped=True,
                provider_name=existing.providerName,
                model_name=existing.modelName,
            )

        outcome = self.chain.qualify(q_input)
        if not outcome.ok or outcome.result is None:
            if outcome.reason == "BAD_REQUEST":
                lead.qualificationStatus = QualificationStatus.FAILED
                self.session.flush()
                logger.error("AI provider bad-request bug for lead %s: %s", lead.id, outcome.message)
                raise QualificationBadRequestError(
                    outcome.message,
                    outcome.bug.provider_name if isinstance(outcome.bug, AiProviderError) else None,
                )
            lead.qualificationStatus = QualificationStatus.PENDING
            self.session.flush()
            raise QualificationRetryableError(outcome.message)

        res = outcome.result
        if existing is None:
            existing = AiQualification(
                id=new_uuid(),
                leadId=lead.id,
                businessSummary=res.businessSummary,
                identifiedProducts=res.identifiedProducts,
                hasProductShowcase=res.hasProductShowcase,
                productEvidenceSnippet=res.productEvidenceSnippet,
                productEvidenceUrl=res.productEvidenceUrl,
                hasOnlineOrdering=res.hasOnlineOrdering,
                orderingEvidenceSnippet=res.orderingEvidenceSnippet,
                orderingEvidenceUrl=res.orderingEvidenceUrl,
                dokanMelaFitPitch=res.dokanMelaFitPitch,
                recommendedOutreach=res.recommendedOutreach,
                outreachLanguage=res.outreachLanguage,
                providerName=res.providerName,
                modelName=res.modelName,
                evidenceHash=evidence_hash,
                rawModelResponse=res.rawModelResponse,
                qualifiedAt=dt,
            )
            self.session.add(existing)
        else:
            existing.businessSummary = res.businessSummary
            existing.identifiedProducts = res.identifiedProducts
            existing.hasProductShowcase = res.hasProductShowcase
            existing.productEvidenceSnippet = res.productEvidenceSnippet
            existing.productEvidenceUrl = res.productEvidenceUrl
            existing.hasOnlineOrdering = res.hasOnlineOrdering
            existing.orderingEvidenceSnippet = res.orderingEvidenceSnippet
            existing.orderingEvidenceUrl = res.orderingEvidenceUrl
            existing.dokanMelaFitPitch = res.dokanMelaFitPitch
            existing.recommendedOutreach = res.recommendedOutreach
            existing.outreachLanguage = res.outreachLanguage
            existing.providerName = res.providerName
            existing.modelName = res.modelName
            existing.evidenceHash = evidence_hash
            existing.rawModelResponse = res.rawModelResponse
            existing.qualifiedAt = dt

        lead.qualificationStatus = QualificationStatus.QUALIFIED
        self.session.flush()
        return QualificationOutcome(
            qualification=existing,
            evidence_hash=evidence_hash,
            skipped=False,
            provider_name=res.providerName,
            model_name=res.modelName,
        )
