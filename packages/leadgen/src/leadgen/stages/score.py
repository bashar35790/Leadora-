"""Deterministic 0-100 lead scoring matrix."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import Lead, LeadScore, new_uuid
from ..models import LeadScoreBreakdown, WebsiteStatus

LEAD_SCORE_WEIGHTS = {
    "activeFacebook": 20,
    "noWebsite": 30,
    "unknownWebsite": 10,
    "publicPhone": 15,
    "publicEmail": 15,
    "productActivity": 10,
    "onlineOrdering": 10,
}


def _has_text(val: str | None) -> bool:
    return isinstance(val, str) and len(val.strip()) > 0


def calculate_lead_score(
    *,
    has_active_facebook: bool,
    website_status: WebsiteStatus,
    has_public_phone: bool,
    has_public_email: bool,
    has_product_showcase: bool = False,
    product_evidence_snippet: str | None = None,
    has_online_ordering: bool = False,
    ordering_evidence_snippet: str | None = None,
) -> LeadScoreBreakdown:
    fb_score = LEAD_SCORE_WEIGHTS["activeFacebook"] if has_active_facebook else 0
    if website_status == WebsiteStatus.NO_WEBSITE_FOUND:
        web_score = LEAD_SCORE_WEIGHTS["noWebsite"]
    elif website_status == WebsiteStatus.UNKNOWN:
        web_score = LEAD_SCORE_WEIGHTS["unknownWebsite"]
    else:
        web_score = 0
    phone_score = LEAD_SCORE_WEIGHTS["publicPhone"] if has_public_phone else 0
    email_score = LEAD_SCORE_WEIGHTS["publicEmail"] if has_public_email else 0
    prod_score = (
        LEAD_SCORE_WEIGHTS["productActivity"]
        if has_product_showcase and _has_text(product_evidence_snippet)
        else 0
    )
    order_score = (
        LEAD_SCORE_WEIGHTS["onlineOrdering"]
        if has_online_ordering and _has_text(ordering_evidence_snippet)
        else 0
    )
    total = fb_score + web_score + phone_score + email_score + prod_score + order_score
    return LeadScoreBreakdown(
        activeFacebookScore=fb_score,
        noWebsiteScore=web_score,
        phoneAvailableScore=phone_score,
        emailAvailableScore=email_score,
        productActivityScore=prod_score,
        onlineOrderingScore=order_score,
        totalScore=total,
    )


class ScoringService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def score_lead(
        self,
        *,
        lead: Lead,
        has_public_phone: bool,
        has_public_email: bool,
        has_product_showcase: bool = False,
        product_evidence_snippet: str | None = None,
        has_online_ordering: bool = False,
        ordering_evidence_snippet: str | None = None,
        now: datetime | None = None,
    ) -> LeadScore:
        dt = now or datetime.now(timezone.utc)
        ws = lead.websiteStatus if isinstance(lead.websiteStatus, WebsiteStatus) else WebsiteStatus(lead.websiteStatus)
        breakdown = calculate_lead_score(
            has_active_facebook=lead.hasActiveFacebook,
            website_status=ws,
            has_public_phone=has_public_phone,
            has_public_email=has_public_email,
            has_product_showcase=has_product_showcase,
            product_evidence_snippet=product_evidence_snippet,
            has_online_ordering=has_online_ordering,
            ordering_evidence_snippet=ordering_evidence_snippet,
        )

        lead.totalScore = breakdown.totalScore
        score_row = self.session.scalar(select(LeadScore).where(LeadScore.leadId == lead.id))
        if score_row is None:
            score_row = LeadScore(
                id=new_uuid(),
                leadId=lead.id,
                **breakdown.model_dump(),
                calculatedAt=dt,
            )
            self.session.add(score_row)
        else:
            score_row.activeFacebookScore = breakdown.activeFacebookScore
            score_row.noWebsiteScore = breakdown.noWebsiteScore
            score_row.phoneAvailableScore = breakdown.phoneAvailableScore
            score_row.emailAvailableScore = breakdown.emailAvailableScore
            score_row.productActivityScore = breakdown.productActivityScore
            score_row.onlineOrderingScore = breakdown.onlineOrderingScore
            score_row.totalScore = breakdown.totalScore
            score_row.calculatedAt = dt

        self.session.flush()
        return score_row
