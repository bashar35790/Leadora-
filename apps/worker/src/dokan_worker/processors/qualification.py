"""AI qualification job processor with pre-filter, fallback chain, and retry policy."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from leadgen.config import EnvSettings, get_settings
from leadgen.db import ActivityLog, AppSetting, Lead, SearchJobLead, User, new_uuid
from leadgen.models import ContactType, JobType, OutreachLanguage, VerificationStatus
from leadgen.stages.qualify import (
    AiLeadQualificationService,
    QualificationBadRequestError,
    QualificationPreFilterError,
)
from leadgen.stages.score import ScoringService

from ..job_run_service import JobRunService


class QualificationProcessor:
    def __init__(
        self,
        session: Session,
        *,
        settings: EnvSettings | None = None,
        qualification_service: AiLeadQualificationService | None = None,
    ) -> None:
        self.session = session
        self.settings = settings or get_settings()
        self.qualification_service = qualification_service or AiLeadQualificationService(
            session, settings=self.settings
        )
        self.scoring_service = ScoringService(session)
        self.job_run_service = JobRunService(session)

    def _resolve_language(self, requested: str | None, lead: Lead) -> OutreachLanguage:
        if requested in ("bn", "en"):
            return requested  # type: ignore[return-value]
        row = self.session.get(AppSetting, "outreachLanguage")
        if row and row.value in ("bn", "en"):
            return row.value
        if lead.aiQualification and lead.aiQualification.outreachLanguage in ("bn", "en"):
            return lead.aiQualification.outreachLanguage  # type: ignore[return-value]
        return "bn"

    def process(self, payload: dict[str, Any], *, attempt_number: int = 1) -> dict[str, Any]:
        lead_id = str(payload.get("leadId") or "").strip()
        if not lead_id:
            raise ValueError("leadId is required")

        lead = self.session.scalar(
            select(Lead)
            .options(
                selectinload(Lead.contacts),
                selectinload(Lead.sources),
                selectinload(Lead.aiQualification),
            )
            .where(Lead.id == lead_id)
        )
        if lead is None:
            raise ValueError(f"Lead not found: {lead_id}")

        now = datetime.now(timezone.utc)
        search_job_id = str(payload.get("searchJobId") or "").strip() or self.session.scalar(
            select(SearchJobLead.searchJobId)
            .where(SearchJobLead.leadId == lead_id)
            .order_by(SearchJobLead.discoveredAt.asc())
        )
        bullmq_id = str(payload.get("bullmqJobId") or f"qualify-{lead_id}")
        if search_job_id:
            self.job_run_service.mark_started(
                search_job_id=search_job_id,
                job_type=JobType.QUALIFY_LEADS,
                bullmq_job_id=bullmq_id,
                attempt_number=attempt_number,
                now=now,
            )

        try:
            lang = self._resolve_language(payload.get("outreachLanguage"), lead)
            valid_contacts = [
                c for c in lead.contacts if c.verificationStatus != VerificationStatus.INVALID
            ]
            has_phone = bool(lead.normalizedPhone) or any(
                c.type in (ContactType.PHONE, ContactType.WHATSAPP) for c in valid_contacts
            )
            has_email = any(c.type == ContactType.EMAIL for c in valid_contacts)

            try:
                outcome = self.qualification_service.qualify_lead(
                    lead=lead,
                    outreach_language=lang,
                    force=bool(payload.get("force")),
                    now=now,
                )
            except (QualificationPreFilterError, QualificationBadRequestError):
                score = self.scoring_service.score_lead(
                    lead=lead,
                    has_public_phone=has_phone,
                    has_public_email=has_email,
                    now=now,
                )
                if search_job_id:
                    self.job_run_service.mark_completed(
                        search_job_id=search_job_id, bullmq_job_id=bullmq_id, now=now
                    )
                self.session.commit()
                return {
                    "leadId": lead_id,
                    "qualificationStatus": "FAILED",
                    "totalScore": score.totalScore,
                    "skipped": True,
                }

            score = self.scoring_service.score_lead(
                lead=lead,
                has_public_phone=has_phone,
                has_public_email=has_email,
                has_product_showcase=outcome.qualification.hasProductShowcase,
                product_evidence_snippet=outcome.qualification.productEvidenceSnippet,
                has_online_ordering=outcome.qualification.hasOnlineOrdering,
                ordering_evidence_snippet=outcome.qualification.orderingEvidenceSnippet,
                now=now,
            )
            if not outcome.skipped:
                req_by = payload.get("requestedBy")
                actor_id = req_by if (req_by and self.session.get(User, req_by)) else None
                self.session.add(
                    ActivityLog(
                        id=new_uuid(),
                        userId=actor_id,
                        action="LEAD_QUALIFIED",
                        entityType="LEAD",
                        entityId=lead_id,
                        metadata_={
                            "totalScore": score.totalScore,
                            "outreachLanguage": lang,
                            "evidenceHash": outcome.evidence_hash,
                            "providerName": outcome.provider_name,
                            "modelName": outcome.model_name,
                        },
                    )
                )
            if search_job_id:
                self.job_run_service.mark_completed(
                    search_job_id=search_job_id, bullmq_job_id=bullmq_id, now=now
                )
            self.session.commit()
            return {
                "leadId": lead_id,
                "qualificationStatus": "QUALIFIED",
                "totalScore": score.totalScore,
                "skipped": outcome.skipped,
                "providerName": outcome.provider_name,
                "modelName": outcome.model_name,
            }
        except Exception as exc:
            if search_job_id:
                self.job_run_service.mark_failed(
                    search_job_id=search_job_id, bullmq_job_id=bullmq_id, error=exc, now=now
                )
            self.session.commit()
            raise
