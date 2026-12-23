"""Discovery job processor: DISCOVERING -> VERIFYING -> EXTRACTING -> QUALIFYING -> DONE/PARTIAL."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from leadgen.cache import CacheKeys, cache_service
from leadgen.config import EnvSettings, get_settings
from leadgen.db import AppSetting, Lead, LeadContact, SearchJob, new_uuid
from leadgen.models import (
    ContactType,
    JobStage,
    JobStatus,
    JobType,
    OutreachLanguage,
    VerificationStatus,
    WebsiteStatus,
)
from leadgen.stages.contacts import ContactExtractorService, ContactVerificationService
from leadgen.stages.discover import (
    DiscoveryOrchestrator,
    create_configured_discovery_providers,
    create_configured_places_verifier,
)
from leadgen.stages.qualify import (
    AiLeadQualificationService,
    QualificationBadRequestError,
    QualificationPreFilterError,
    QualificationRetryableError,
)
from leadgen.stages.score import ScoringService
from leadgen.stages.website_checker import WebsiteCheckerService
from leadgen.text_utils import canonicalize_facebook_url

from ..job_run_service import JobRunService

logger = logging.getLogger(__name__)


def _collect_metadata_strings(metadata: dict[str, Any] | None) -> list[str]:
    if not isinstance(metadata, dict):
        return []
    skip = {
        "id", "externalId", "placeId", "provider", "sourceUrl",
        "osmId", "osmType", "attribution", "attributionUrl",
    }
    return [
        v.strip()
        for k, v in metadata.items()
        if k not in skip and isinstance(v, str) and v.strip()
    ]


class DiscoveryProcessor:
    def __init__(
        self,
        session: Session,
        *,
        settings: EnvSettings | None = None,
        website_checker: WebsiteCheckerService | None = None,
        qualification_service: AiLeadQualificationService | None = None,
    ) -> None:
        self.session = session
        self.settings = settings or get_settings()
        self.website_checker = website_checker or WebsiteCheckerService()
        self.contact_extractor = ContactExtractorService()
        self.contact_verifier = ContactVerificationService(session)
        self.qualification_service = qualification_service or AiLeadQualificationService(
            session, settings=self.settings
        )
        self.scoring_service = ScoringService(session)
        self.job_run_service = JobRunService(session)

    def _resolve_outreach_language(self) -> OutreachLanguage:
        row = self.session.get(AppSetting, "outreachLanguage")
        return "en" if (row and row.value == "en") else "bn"

    def process(self, payload: dict[str, Any], *, attempt_number: int = 1) -> dict[str, Any]:
        search_job_id = str(payload.get("searchJobId") or "").strip()
        if not search_job_id:
            raise ValueError("searchJobId is required")

        search_job = self.session.get(SearchJob, search_job_id)
        if search_job is None:
            raise ValueError(f"SearchJob not found: {search_job_id}")

        bullmq_job_id = str(payload.get("bullmqJobId") or f"discover-{search_job_id}").strip()
        now = datetime.now(timezone.utc)
        current_stage = JobStage.DISCOVERING

        def update_progress(stage: JobStage, progress: int, **extra: Any) -> None:
            nonlocal current_stage
            current_stage = stage
            search_job.status = JobStatus.ACTIVE
            search_job.stage = stage
            search_job.progress = progress
            search_job.errorMessage = None
            for k, v in extra.items():
                setattr(search_job, k, v)
            self.session.commit()

        self.job_run_service.mark_started(
            search_job_id=search_job_id,
            job_type=JobType.DISCOVER_BUSINESSES,
            bullmq_job_id=bullmq_job_id,
            attempt_number=attempt_number,
            now=now,
        )
        self.session.commit()

        try:
            # Stage 1: DISCOVERING
            update_progress(JobStage.DISCOVERING, 10, startedAt=now)
            providers = create_configured_discovery_providers(self.settings)
            verifier = create_configured_places_verifier(self.settings)
            orchestrator = DiscoveryOrchestrator(self.session, verifier=verifier)

            orch_result = orchestrator.run(
                search_job_id=search_job_id,
                created_by_id=search_job.createdById,
                category=search_job.category,
                location=search_job.location,
                keywords=list(search_job.keywords or []),
                limit=search_job.leadLimit,
                providers=providers,
                now=now,
                update_job_status=False,
            )
            update_progress(JobStage.DISCOVERING, 35, totalFound=orch_result.processed)

            # Stage 2: VERIFYING
            update_progress(JobStage.VERIFYING, 45)
            for lead in orch_result.leads:
                chk = self.website_checker.check(
                    business_name=lead.businessName,
                    candidate_url=lead.websiteUrl,
                    now=now,
                )
                lead.websiteStatus = chk.status
                lead.websiteCheckedAt = chk.checked_at
                lead.websiteUrl = chk.website_url or lead.websiteUrl
                try:
                    with self.session.begin_nested():
                        lead.normalizedDomain = chk.normalized_domain
                        self.session.flush()
                except IntegrityError:
                    pass
                from leadgen.db import LeadSource
                self.session.add(
                    LeadSource(
                        id=new_uuid(),
                        leadId=lead.id,
                        provider="DIRECT_PROBE",
                        sourceUrl=chk.evidence_url or lead.websiteUrl,
                        metadata_={
                            "status": chk.status.value,
                            "reason": chk.reason,
                            "evidenceSnippet": chk.evidence_snippet,
                        },
                        collectedAt=now,
                    )
                )
            update_progress(JobStage.VERIFYING, 60)

            # Stage 3: EXTRACTING
            update_progress(JobStage.EXTRACTING, 65)
            for lead in orch_result.leads:
                biz = next(
                    (
                        b
                        for b in orch_result.businesses
                        if b.business_name == lead.businessName
                        or (b.facebook_url and canonicalize_facebook_url(b.facebook_url) == lead.facebookUrl)
                    ),
                    None,
                )
                src_url = lead.facebookUrl or lead.websiteUrl or "https://dokanmela.local/discovery"
                snippets = _collect_metadata_strings(biz.metadata if biz else None)
                extracted = self.contact_extractor.extract(
                    source_url=src_url,
                    text="\n".join(snippets),
                    phone_hint=lead.normalizedPhone,
                    now=now,
                )
                if extracted:
                    self.contact_verifier.record_contacts(lead_id=lead.id, contacts=extracted)
            update_progress(JobStage.EXTRACTING, 75)

            # Stage 4: QUALIFYING
            update_progress(JobStage.QUALIFYING, 80)
            lang = self._resolve_outreach_language()
            qualified_count = 0

            for lead in orch_result.leads:
                # Reload with contacts/sources for qualification + scoring
                full_lead = self.session.scalar(
                    select(Lead)
                    .options(selectinload(Lead.contacts), selectinload(Lead.sources))
                    .where(Lead.id == lead.id)
                )
                if full_lead is None:
                    continue

                if search_job.requireFacebook and not full_lead.hasActiveFacebook and not full_lead.facebookUrl:
                    continue

                ws = (
                    full_lead.websiteStatus
                    if isinstance(full_lead.websiteStatus, WebsiteStatus)
                    else WebsiteStatus(full_lead.websiteStatus)
                )
                if search_job.noWebsiteOnly:
                    allowed = (
                        [WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]
                        if search_job.includeUnknownWebsite
                        else [WebsiteStatus.NO_WEBSITE_FOUND]
                    )
                    if ws not in allowed:
                        continue

                valid_contacts = [
                    c for c in full_lead.contacts if c.verificationStatus != VerificationStatus.INVALID
                ]
                has_phone = bool(full_lead.normalizedPhone) or any(
                    c.type in (ContactType.PHONE, ContactType.WHATSAPP) for c in valid_contacts
                )
                has_email = any(c.type == ContactType.EMAIL for c in valid_contacts)
                if search_job.requirePhone and not has_phone:
                    continue

                has_prod = False
                prod_snip: str | None = None
                has_ord = False
                ord_snip: str | None = None
                try:
                    outcome = self.qualification_service.qualify_lead(
                        lead=full_lead, outreach_language=lang, now=now
                    )
                    has_prod = outcome.qualification.hasProductShowcase
                    prod_snip = outcome.qualification.productEvidenceSnippet
                    has_ord = outcome.qualification.hasOnlineOrdering
                    ord_snip = outcome.qualification.orderingEvidenceSnippet
                    qualified_count += 1
                except (QualificationPreFilterError, QualificationBadRequestError, QualificationRetryableError) as exc:
                    logger.warning("Lead %s not qualified during discovery: %s", full_lead.id, exc)

                self.scoring_service.score_lead(
                    lead=full_lead,
                    has_public_phone=has_phone,
                    has_public_email=has_email,
                    has_product_showcase=has_prod,
                    product_evidence_snippet=prod_snip,
                    has_online_ordering=has_ord,
                    ordering_evidence_snippet=ord_snip,
                    now=now,
                )

            update_progress(JobStage.QUALIFYING, 95, qualifiedCount=qualified_count)

            # Stage 5: DONE / PARTIAL
            completed_at = datetime.now(timezone.utc)
            final_status = JobStatus.PARTIAL if orch_result.partial else JobStatus.COMPLETED
            skipped_names = sorted({s["provider"] for s in orch_result.skipped_providers})
            search_job.status = final_status
            search_job.stage = JobStage.DONE
            search_job.progress = 100
            search_job.totalFound = orch_result.processed
            search_job.qualifiedCount = qualified_count
            search_job.completedAt = completed_at
            search_job.errorMessage = (
                f"Provider quota exhausted; skipped {', '.join(skipped_names)}. Resumable after daily quota reset."
                if orch_result.partial
                else None
            )
            self.job_run_service.mark_completed(
                search_job_id=search_job_id,
                bullmq_job_id=bullmq_job_id,
                now=completed_at,
            )
            self.session.commit()
            cache_service.delete(CacheKeys.analytics_overview(search_job.createdById))
            return {
                "searchJobId": search_job_id,
                "status": final_status.value,
                "totalFound": orch_result.processed,
                "qualifiedCount": qualified_count,
            }
        except Exception as exc:
            self.session.rollback()
            job_reload = self.session.get(SearchJob, search_job_id)
            if job_reload is not None:
                job_reload.status = JobStatus.FAILED
                job_reload.stage = current_stage
                job_reload.errorMessage = str(exc)[:2000]
                job_reload.completedAt = datetime.now(timezone.utc)
            self.job_run_service.mark_failed(
                search_job_id=search_job_id,
                bullmq_job_id=bullmq_job_id,
                error=exc,
            )
            self.session.commit()
            raise
