"""Discovery ingestion & orchestration coordinating Overture Maps, OSM Overpass, Brave Search, Mock, and Places verify mode."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..adapters.brave import BraveSearchProvider
from ..adapters.mock_discovery import MockDiscoveryProvider
from ..adapters.osm import OsmOverpassProvider
from ..adapters.overture import OvertureDiscoveryProvider
from ..adapters.places import (
    GOOGLE_PLACES_PROVIDER_NAME,
    GooglePlacesVerifyProvider,
    PlacesCacheService,
)
from ..budget import ProviderQuota
from ..config import EnvSettings, OvertureConfig, get_settings
from ..db import Lead, LeadSource, SearchJob, SearchJobLead, new_uuid
from ..models import (
    OSM_ATTRIBUTION_TEXT,
    DiscoveredBusiness,
    DiscoverySearchInput,
    DiscoverySearchResult,
    JobStatus,
    WebsiteStatus,
)
from .dedup import DedupCandidate, DedupService


class DiscoveryProvider(Protocol):
    name: str
    manages_quota: bool

    def search(self, query: DiscoverySearchInput) -> DiscoverySearchResult:
        ...


@dataclass
class DiscoveryIngestionSummary:
    processed: int
    created: int
    matched: int
    leads: list[Lead]
    businesses: list[DiscoveredBusiness]


class DiscoveryIngestionService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.dedup = DedupService(session)

    def ingest(
        self,
        *,
        search_job_id: str,
        created_by_id: str | None,
        provider_name: str,
        businesses: list[DiscoveredBusiness],
        now: datetime | None = None,
    ) -> DiscoveryIngestionSummary:
        dt = now or datetime.now(timezone.utc)
        created = 0
        matched = 0
        leads: list[Lead] = []

        for item in businesses:
            if item.is_closed:
                continue
            dedup_res = self.dedup.find_or_create_lead(
                DedupCandidate(
                    business_name=item.business_name,
                    category=item.category,
                    location=item.location,
                    address=item.address,
                    city=item.city,
                    latitude=item.latitude,
                    longitude=item.longitude,
                    osm_id=item.osm_id,
                    google_place_id=item.google_place_id,
                    facebook_url=item.facebook_url,
                    facebook_page_id=item.facebook_page_id,
                    has_active_facebook=bool(item.facebook_url),
                    website_url=item.website_url,
                    normalized_phone=item.phone,
                    created_by_id=created_by_id,
                    first_discovered_by_job_id=search_job_id,
                    source_provider=item.provider or provider_name,
                    source_external_id=item.external_id,
                )
            )
            lead = dedup_res.lead
            if dedup_res.is_new:
                created += 1
            else:
                matched += 1
                # Enrich missing fields on existing matched leads
                if item.website_url and not lead.websiteUrl:
                    lead.websiteUrl = item.website_url
                if item.facebook_url and not lead.facebookUrl:
                    lead.facebookUrl = item.facebook_url
                    lead.hasActiveFacebook = True

            # Link SearchJobLead idempotently
            link = self.session.scalar(
                select(SearchJobLead).where(
                    SearchJobLead.searchJobId == search_job_id,
                    SearchJobLead.leadId == lead.id,
                )
            )
            if link is None:
                self.session.add(
                    SearchJobLead(
                        id=new_uuid(),
                        searchJobId=search_job_id,
                        leadId=lead.id,
                        isNew=dedup_res.is_new,
                        discoveredAt=dt,
                    )
                )

            # Record LeadSource if not already recorded for (leadId, provider, externalId)
            src_provider = item.provider or provider_name
            ext_id = item.external_id or item.osm_id or item.google_place_id
            existing_src = self.session.scalar(
                select(LeadSource).where(
                    LeadSource.leadId == lead.id,
                    LeadSource.provider == src_provider,
                    LeadSource.externalId == ext_id,
                )
            )
            if existing_src is None:
                self.session.add(
                    LeadSource(
                        id=new_uuid(),
                        leadId=lead.id,
                        provider=src_provider,
                        externalId=ext_id,
                        sourceUrl=item.source_url,
                        metadata_=item.metadata or None,
                        collectedAt=dt,
                    )
                )
            leads.append(lead)

        self.session.flush()
        return DiscoveryIngestionSummary(
            processed=len(leads),
            created=created,
            matched=matched,
            leads=leads,
            businesses=businesses,
        )


def create_configured_discovery_providers(
    settings: EnvSettings | None = None,
    *,
    quota: ProviderQuota | None = None,
) -> list[DiscoveryProvider]:
    cfg = settings or get_settings()
    if cfg.use_mock_providers:
        return [MockDiscoveryProvider()]

    providers: list[DiscoveryProvider] = []
    if cfg.overture_enabled:
        providers.append(OvertureDiscoveryProvider(OvertureConfig(release=cfg.overture_release)))
    providers.append(OsmOverpassProvider(settings=cfg, quota=quota))
    if cfg.brave_search_api_key:
        providers.append(BraveSearchProvider(api_key=cfg.brave_search_api_key, quota=quota))
    return providers


def create_configured_places_verifier(
    settings: EnvSettings | None = None,
    *,
    quota: ProviderQuota | None = None,
) -> GooglePlacesVerifyProvider | None:
    cfg = settings or get_settings()
    if cfg.use_mock_providers or not cfg.google_places_api_key:
        return None
    return GooglePlacesVerifyProvider(api_key=cfg.google_places_api_key, quota=quota)


@dataclass
class DiscoveryOrchestratorResult:
    search_job_id: str
    provider: str
    status: str
    partial: bool
    businesses: list[DiscoveredBusiness] = field(default_factory=list)
    leads: list[Lead] = field(default_factory=list)
    created: int = 0
    matched: int = 0
    processed: int = 0
    skipped_providers: list[dict[str, str]] = field(default_factory=list)
    attribution: str | None = None


class DiscoveryOrchestrator:
    def __init__(
        self,
        session: Session,
        *,
        quota: ProviderQuota | None = None,
        verifier: GooglePlacesVerifyProvider | None = None,
    ) -> None:
        self.session = session
        self.quota = quota
        self.ingestion = DiscoveryIngestionService(session)
        self.places_cache = PlacesCacheService(session)
        self.verifier = verifier

    def run(
        self,
        *,
        search_job_id: str,
        created_by_id: str | None,
        category: str,
        location: str,
        keywords: list[str] | None = None,
        limit: int = 50,
        providers: list[DiscoveryProvider] | None = None,
        now: datetime | None = None,
        update_job_status: bool = True,
    ) -> DiscoveryOrchestratorResult:
        dt = now or datetime.now(timezone.utc)
        active_providers = [
            p for p in (providers or []) if p.name != GOOGLE_PLACES_PROVIDER_NAME
        ]
        skipped: list[dict[str, str]] = []
        all_businesses: list[DiscoveredBusiness] = []
        leads_by_id: dict[str, Lead] = {}
        provider_names: list[str] = []
        created = 0
        matched = 0
        processed = 0
        attribution: str | None = None

        for provider in active_providers:
            provider_names.append(provider.name)
            if self.quota is not None:
                if getattr(provider, "manages_quota", False):
                    if self.quota.is_exhausted(provider.name, dt):
                        skipped.append({"provider": provider.name, "reason": "QUOTA_EXHAUSTED"})
                        continue
                else:
                    q_res = self.quota.consume(provider.name, dt)
                    if not q_res.allowed:
                        skipped.append({"provider": provider.name, "reason": "QUOTA_EXHAUSTED"})
                        continue

            result = provider.search(
                DiscoverySearchInput(
                    category=category,
                    location=location,
                    keywords=keywords or [],
                    limit=limit,
                )
            )
            meta = result.metadata or {}
            if meta.get("skipped") and meta.get("skippedReason") == "QUOTA_EXHAUSTED":
                skipped.append({"provider": provider.name, "reason": "QUOTA_EXHAUSTED"})
            if isinstance(meta.get("attribution"), str):
                attribution = meta["attribution"]

            summary = self.ingestion.ingest(
                search_job_id=search_job_id,
                created_by_id=created_by_id,
                provider_name=result.provider,
                businesses=result.businesses,
                now=dt,
            )
            processed += summary.processed
            created += summary.created
            matched += summary.matched
            all_businesses.extend(summary.businesses)
            for lead in summary.leads:
                leads_by_id[lead.id] = lead

        places_partial = False
        if self.verifier is not None:
            for lead in leads_by_id.values():
                if self.quota is not None:
                    q_res = self.quota.consume(GOOGLE_PLACES_PROVIDER_NAME, dt)
                    if not q_res.allowed:
                        places_partial = True
                        skipped.append({"provider": GOOGLE_PLACES_PROVIDER_NAME, "reason": "QUOTA_EXHAUSTED"})
                        break

                ver = self.verifier.verify(
                    lead.businessName,
                    lead.location or lead.city or "Bangladesh",
                    skip_quota_check=self.quota is not None,
                )
                if ver.skipped:
                    places_partial = True
                    skipped.append({"provider": GOOGLE_PLACES_PROVIDER_NAME, "reason": ver.skipped_reason or "QUOTA_EXHAUSTED"})
                    break

                if ver.place_id:
                    self.places_cache.record_place_source(
                        lead_id=lead.id,
                        place_id=ver.place_id,
                        fields={"websiteUri": ver.website_uri},
                        metadata={"verifyMode": True, "hasWebsite": ver.has_website},
                        now=dt,
                    )
                if ver.has_website:
                    lead.websiteStatus = WebsiteStatus.HAS_WEBSITE
                    lead.websiteCheckedAt = dt
                    if ver.website_uri and not lead.websiteUrl:
                        lead.websiteUrl = ver.website_uri

        partial = bool(skipped) or places_partial
        status_str = "PARTIAL" if partial else "COMPLETED"
        if partial and update_job_status:
            job = self.session.get(SearchJob, search_job_id)
            if job is not None:
                names = ", ".join(dict.fromkeys(s["provider"] for s in skipped))
                job.status = JobStatus.PARTIAL
                job.errorMessage = f"Provider quota exhausted; skipped {names}. Resumable after daily quota reset."
                self.session.flush()

        if attribution is None and any(b.provider == "OSM" for b in all_businesses):
            attribution = OSM_ATTRIBUTION_TEXT

        return DiscoveryOrchestratorResult(
            search_job_id=search_job_id,
            provider=",".join(provider_names) or GOOGLE_PLACES_PROVIDER_NAME,
            status=status_str,
            partial=partial,
            businesses=all_businesses,
            leads=list(leads_by_id.values()),
            created=created,
            matched=matched,
            processed=processed,
            skipped_providers=skipped,
            attribution=attribution,
        )
