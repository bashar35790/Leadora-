"""Website verification job processor."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from leadgen.db import Lead, LeadSource, SearchJobLead, new_uuid
from leadgen.models import JobType
from leadgen.stages.website_checker import WebsiteCheckerService

from ..job_run_service import JobRunService


class VerificationProcessor:
    def __init__(
        self,
        session: Session,
        *,
        website_checker: WebsiteCheckerService | None = None,
    ) -> None:
        self.session = session
        self.website_checker = website_checker or WebsiteCheckerService()
        self.job_run_service = JobRunService(session)

    def process(self, payload: dict[str, Any], *, attempt_number: int = 1) -> dict[str, Any]:
        lead_id = str(payload.get("leadId") or "").strip()
        if not lead_id:
            raise ValueError("leadId is required")
        lead = self.session.get(Lead, lead_id)
        if lead is None:
            raise ValueError(f"Lead not found: {lead_id}")

        now = datetime.now(timezone.utc)
        search_job_id = str(payload.get("searchJobId") or "").strip() or self.session.scalar(
            select(SearchJobLead.searchJobId)
            .where(SearchJobLead.leadId == lead_id)
            .order_by(SearchJobLead.discoveredAt.asc())
        )
        bullmq_id = str(payload.get("bullmqJobId") or f"verify-{lead_id}-{int(now.timestamp() // 60)}")
        if search_job_id:
            self.job_run_service.mark_started(
                search_job_id=search_job_id,
                job_type=JobType.CHECK_WEBSITES,
                bullmq_job_id=bullmq_id,
                attempt_number=attempt_number,
                now=now,
            )

        try:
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
            if search_job_id:
                self.job_run_service.mark_completed(
                    search_job_id=search_job_id, bullmq_job_id=bullmq_id, now=now
                )
            self.session.commit()
            return {"leadId": lead_id, "websiteStatus": chk.status.value, "reason": chk.reason}
        except Exception as exc:
            if search_job_id:
                self.job_run_service.mark_failed(
                    search_job_id=search_job_id, bullmq_job_id=bullmq_id, error=exc, now=now
                )
            self.session.commit()
            raise
