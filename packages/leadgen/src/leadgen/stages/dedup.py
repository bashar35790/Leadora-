"""Ordered deduplication cascade with OSM ID, Haversine distance (<= 150m), and race-condition handling."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import Lead, LeadSource, new_uuid
from ..models import OSM_FUZZY_MATCH_DISTANCE_METERS, OSM_FUZZY_MATCH_THRESHOLD
from ..phone import normalize_bd_phone
from ..text_utils import (
    calculate_string_similarity,
    canonicalize_facebook_url,
    haversine_distance_meters,
    normalize_business_name,
    normalize_domain,
)


@dataclass
class DedupCandidate:
    business_name: str
    category: str
    location: str
    address: str | None = None
    city: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    osm_id: str | None = None
    google_place_id: str | None = None
    facebook_url: str | None = None
    facebook_page_id: str | None = None
    has_active_facebook: bool = False
    website_url: str | None = None
    normalized_domain: str | None = None
    normalized_phone: str | None = None
    created_by_id: str | None = None
    first_discovered_by_job_id: str | None = None
    source_provider: str | None = None
    source_external_id: str | None = None


@dataclass
class DedupResult:
    lead: Lead
    is_new: bool
    matched_by: str | None = None


class DedupService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def find_existing_lead(self, candidate: DedupCandidate) -> tuple[Lead, str] | None:
        owner_id = (candidate.created_by_id or "").strip() or None

        # 1. Google Place ID
        place_id = (candidate.google_place_id or "").strip() or (
            (candidate.source_external_id or "").strip()
            if (candidate.source_provider or "").strip() == "GOOGLE_PLACES"
            else ""
        )
        if place_id:
            stmt = (
                select(Lead)
                .join(LeadSource, LeadSource.leadId == Lead.id)
                .where(
                    LeadSource.provider == "GOOGLE_PLACES",
                    LeadSource.externalId == place_id,
                    Lead.createdById == owner_id,
                )
            )
            found = self.session.scalar(stmt)
            if found is not None:
                return found, "GOOGLE_PLACE_ID"

        # 2. OSM ID
        osm_id = (candidate.osm_id or "").strip() or (
            (candidate.source_external_id or "").strip()
            if (candidate.source_provider or "").strip() == "OSM"
            else ""
        )
        if osm_id:
            found = self.session.scalar(
                select(Lead).where(Lead.createdById == owner_id, Lead.osmId == osm_id)
            )
            if found is not None:
                return found, "OSM_ID"

        # 3. Canonical Facebook URL
        fb_url = canonicalize_facebook_url(candidate.facebook_url) or (
            (candidate.facebook_url or "").strip() or None
        )
        if fb_url:
            found = self.session.scalar(
                select(Lead).where(Lead.createdById == owner_id, Lead.facebookUrl == fb_url)
            )
            if found is not None:
                return found, "FACEBOOK_URL"

        # 4. Canonical Domain
        domain = normalize_domain(candidate.normalized_domain or candidate.website_url)
        if domain:
            found = self.session.scalar(
                select(Lead).where(Lead.createdById == owner_id, Lead.normalizedDomain == domain)
            )
            if found is not None:
                return found, "DOMAIN"

        # 5. E.164 BD Phone
        phone = normalize_bd_phone(candidate.normalized_phone)
        if phone:
            found = self.session.scalar(
                select(Lead).where(Lead.createdById == owner_id, Lead.normalizedPhone == phone)
            )
            if found is not None:
                return found, "PHONE"

        # 6. Fuzzy Name + City (+ Haversine <= 150m when both have coords)
        city = (candidate.city or "").strip()
        bname = (candidate.business_name or "").strip()
        if city and bname:
            rows = self.session.scalars(
                select(Lead)
                .where(Lead.createdById == owner_id, func.lower(Lead.city) == city.lower())
                .limit(50)
            ).all()
            cand_has_coords = (
                candidate.latitude is not None and candidate.longitude is not None
            )
            best_lead: Lead | None = None
            best_sim = 0.0
            for lead in rows:
                sim = calculate_string_similarity(bname, lead.businessName)
                if sim < OSM_FUZZY_MATCH_THRESHOLD:
                    continue
                if cand_has_coords and lead.latitude is not None and lead.longitude is not None:
                    dist = haversine_distance_meters(
                        float(candidate.latitude),
                        float(candidate.longitude),
                        float(lead.latitude),
                        float(lead.longitude),
                    )
                    if dist > OSM_FUZZY_MATCH_DISTANCE_METERS:
                        continue
                if sim > best_sim:
                    best_sim = sim
                    best_lead = lead
            if best_lead is not None:
                return best_lead, "FUZZY_NAME_CITY"

        return None

    def find_or_create_lead(self, candidate: DedupCandidate) -> DedupResult:
        existing = self.find_existing_lead(candidate)
        if existing is not None:
            return DedupResult(lead=existing[0], is_new=False, matched_by=existing[1])

        fb_url = canonicalize_facebook_url(candidate.facebook_url) or (
            (candidate.facebook_url or "").strip() or None
        )
        lead = Lead(
            id=new_uuid(),
            businessName=candidate.business_name.strip(),
            normalizedName=normalize_business_name(candidate.business_name),
            category=candidate.category.strip(),
            location=candidate.location.strip(),
            address=candidate.address,
            city=candidate.city,
            latitude=candidate.latitude,
            longitude=candidate.longitude,
            osmId=(candidate.osm_id or "").strip() or None,
            facebookUrl=fb_url,
            facebookPageId=candidate.facebook_page_id,
            hasActiveFacebook=candidate.has_active_facebook or bool(fb_url),
            websiteUrl=candidate.website_url,
            normalizedDomain=normalize_domain(candidate.normalized_domain or candidate.website_url),
            normalizedPhone=normalize_bd_phone(candidate.normalized_phone),
            createdById=(candidate.created_by_id or "").strip() or None,
            firstDiscoveredByJobId=candidate.first_discovered_by_job_id,
        )
        try:
            with self.session.begin_nested():
                self.session.add(lead)
                self.session.flush()
            return DedupResult(lead=lead, is_new=True, matched_by=None)
        except IntegrityError:
            existing = self.find_existing_lead(candidate)
            if existing is not None:
                return DedupResult(lead=existing[0], is_new=False, matched_by="RACE_CONDITION")
            raise
