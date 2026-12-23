"""Analytics overview routes: /api/v1/analytics/overview."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from leadgen.cache import CACHE_TTL_ANALYTICS_OVERVIEW, CacheKeys, cache_service
from leadgen.db import Lead, LeadContact
from leadgen.models import ContactType, VerificationStatus, WebsiteStatus

from ..deps import CurrentUser, get_current_user, get_db

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])

HIGH_POTENTIAL_SCORE = 75
SCORE_BUCKETS = (
    ("0-24", 0, 24),
    ("25-49", 25, 49),
    ("50-74", 50, 74),
    ("75-100", 75, 100),
)


def _compute_overview(db: Session, user_id: str) -> dict:
    scores = list(db.scalars(select(Lead.totalScore).where(Lead.createdById == user_id)).all())
    no_website = (
        db.scalar(
            select(func.count())
            .select_from(Lead)
            .where(Lead.createdById == user_id, Lead.websiteStatus == WebsiteStatus.NO_WEBSITE_FOUND)
        )
        or 0
    )
    verified_phones = (
        db.scalar(
            select(func.count())
            .select_from(LeadContact)
            .join(Lead, Lead.id == LeadContact.leadId)
            .where(
                Lead.createdById == user_id,
                LeadContact.type == ContactType.PHONE,
                LeadContact.verificationStatus == VerificationStatus.VERIFIED,
            )
        )
        or 0
    )
    cat_rows = db.execute(
        select(Lead.category, func.count().label("cnt"))
        .where(Lead.createdById == user_id)
        .group_by(Lead.category)
    ).all()

    total_leads = len(scores)
    high_potential = sum(1 for s in scores if s >= HIGH_POTENTIAL_SCORE)
    score_dist = {
        label: sum(1 for s in scores if lo <= s <= hi) for label, lo, hi in SCORE_BUCKETS
    }
    cat_sorted = sorted(cat_rows, key=lambda r: (-r[1], r[0]))
    cat_breakdown = {cat: cnt for cat, cnt in cat_sorted}

    return {
        "totalLeads": total_leads,
        "noWebsiteCount": no_website,
        "verifiedPhoneCount": verified_phones,
        "highPotentialCount": high_potential,
        "scoreDistribution": score_dist,
        "categoryBreakdown": cat_breakdown,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


def _format_response(overview: dict) -> dict:
    return {
        "totalLeads": overview["totalLeads"],
        "noWebsiteLeads": overview["noWebsiteCount"],
        "verifiedPhones": overview["verifiedPhoneCount"],
        "highPotentialLeads": overview["highPotentialCount"],
        "highPotentialThreshold": HIGH_POTENTIAL_SCORE,
        "scoreDistribution": [
            {"bucket": k, "count": v} for k, v in overview["scoreDistribution"].items()
        ],
        "categoryBreakdown": [
            {"category": k, "count": v} for k, v in overview["categoryBreakdown"].items()
        ],
    }


@router.get("/overview")
def get_analytics_overview(
    refresh: str | None = Query(default=None),
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    force_refresh = (refresh or "").strip().lower() == "true"
    cache_key = CacheKeys.analytics_overview(user.id)

    if not force_refresh:
        cached = cache_service.get(cache_key)
        if isinstance(cached, dict) and "totalLeads" in cached:
            return {"success": True, "data": _format_response(cached)}

    overview = _compute_overview(db, user.id)
    cache_service.set(cache_key, overview, CACHE_TTL_ANALYTICS_OVERVIEW)
    return {"success": True, "data": _format_response(overview)}
