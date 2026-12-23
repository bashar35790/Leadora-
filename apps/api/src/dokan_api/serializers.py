"""JSON serialization helpers converting SQLAlchemy ORM rows into exact frontend DTOs."""
from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any

from leadgen.db import (
    ActivityLog,
    AiQualification,
    JobRun,
    Lead,
    LeadContact,
    LeadNote,
    LeadScore,
    LeadSource,
    SearchJob,
    User,
)


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt is not None else None


def _enum_val(v: Any) -> Any:
    return v.value if isinstance(v, Enum) else v


def serialize_user(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": _enum_val(user.role),
        "createdAt": _iso(user.createdAt),
        "updatedAt": _iso(user.updatedAt),
    }


def serialize_contact(c: LeadContact) -> dict[str, Any]:
    return {
        "id": c.id,
        "leadId": c.leadId,
        "type": _enum_val(c.type),
        "value": c.value,
        "verificationStatus": _enum_val(c.verificationStatus),
        "sourceUrl": c.sourceUrl,
        "extractedAt": _iso(c.extractedAt),
    }


def serialize_source(s: LeadSource) -> dict[str, Any]:
    return {
        "id": s.id,
        "leadId": s.leadId,
        "provider": s.provider,
        "externalId": s.externalId,
        "sourceUrl": s.sourceUrl,
        "metadata": s.metadata_,
        "collectedAt": _iso(s.collectedAt),
        "refreshAfter": _iso(s.refreshAfter),
    }


def serialize_score(s: LeadScore | None) -> dict[str, Any] | None:
    if s is None:
        return None
    return {
        "id": s.id,
        "leadId": s.leadId,
        "activeFacebookScore": s.activeFacebookScore,
        "noWebsiteScore": s.noWebsiteScore,
        "phoneAvailableScore": s.phoneAvailableScore,
        "emailAvailableScore": s.emailAvailableScore,
        "productActivityScore": s.productActivityScore,
        "onlineOrderingScore": s.onlineOrderingScore,
        "totalScore": s.totalScore,
        "calculatedAt": _iso(s.calculatedAt),
    }


def serialize_ai(a: AiQualification | None) -> dict[str, Any] | None:
    if a is None:
        return None
    return {
        "id": a.id,
        "leadId": a.leadId,
        "businessSummary": a.businessSummary,
        "identifiedProducts": list(a.identifiedProducts or []),
        "hasProductShowcase": a.hasProductShowcase,
        "productEvidenceSnippet": a.productEvidenceSnippet,
        "productEvidenceUrl": a.productEvidenceUrl,
        "hasOnlineOrdering": a.hasOnlineOrdering,
        "orderingEvidenceSnippet": a.orderingEvidenceSnippet,
        "orderingEvidenceUrl": a.orderingEvidenceUrl,
        "dokanMelaFitPitch": a.dokanMelaFitPitch,
        "recommendedOutreach": a.recommendedOutreach,
        "outreachLanguage": a.outreachLanguage,
        "providerName": a.providerName,
        "modelName": a.modelName,
        "evidenceHash": a.evidenceHash,
        "qualifiedAt": _iso(a.qualifiedAt),
    }


def serialize_note(n: LeadNote) -> dict[str, Any]:
    return {
        "id": n.id,
        "leadId": n.leadId,
        "userId": n.userId,
        "text": n.text,
        "createdAt": _iso(n.createdAt),
        "user": (
            {"id": n.user.id, "name": n.user.name, "email": n.user.email}
            if n.user is not None
            else None
        ),
    }


def serialize_activity(a: ActivityLog) -> dict[str, Any]:
    return {
        "id": a.id,
        "userId": a.userId,
        "action": a.action,
        "entityType": a.entityType,
        "entityId": a.entityId,
        "metadata": a.metadata_,
        "ipAddress": a.ipAddress,
        "createdAt": _iso(a.createdAt),
        "user": (
            {"id": a.user.id, "name": a.user.name, "email": a.user.email}
            if a.user is not None
            else None
        ),
    }


def serialize_lead(lead: Lead, *, include_relations: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": lead.id,
        "businessName": lead.businessName,
        "normalizedName": lead.normalizedName,
        "category": lead.category,
        "location": lead.location,
        "address": lead.address,
        "city": lead.city,
        "status": _enum_val(lead.status),
        "createdById": lead.createdById,
        "firstDiscoveredByJobId": lead.firstDiscoveredByJobId,
        "latitude": lead.latitude,
        "longitude": lead.longitude,
        "osmId": lead.osmId,
        "qualificationStatus": _enum_val(lead.qualificationStatus),
        "facebookUrl": lead.facebookUrl,
        "facebookPageId": lead.facebookPageId,
        "hasActiveFacebook": lead.hasActiveFacebook,
        "websiteUrl": lead.websiteUrl,
        "normalizedDomain": lead.normalizedDomain,
        "websiteStatus": _enum_val(lead.websiteStatus),
        "websiteCheckedAt": _iso(lead.websiteCheckedAt),
        "normalizedPhone": lead.normalizedPhone,
        "totalScore": lead.totalScore,
        "createdAt": _iso(lead.createdAt),
        "updatedAt": _iso(lead.updatedAt),
    }
    if include_relations:
        contacts = sorted(lead.contacts or [], key=lambda c: c.extractedAt, reverse=True)
        sources = sorted(lead.sources or [], key=lambda s: s.collectedAt, reverse=True)
        notes = sorted(lead.notes or [], key=lambda n: n.createdAt, reverse=True)
        data["contacts"] = [serialize_contact(c) for c in contacts]
        data["sources"] = [serialize_source(s) for s in sources]
        data["scoreBreakdown"] = serialize_score(lead.scoreBreakdown)
        data["aiQualification"] = serialize_ai(lead.aiQualification)
        data["notes"] = [serialize_note(n) for n in notes]
    return data


def serialize_job_run(r: JobRun) -> dict[str, Any]:
    return {
        "id": r.id,
        "searchJobId": r.searchJobId,
        "jobType": _enum_val(r.jobType),
        "bullmqJobId": r.bullmqJobId,
        "status": _enum_val(r.status),
        "attempts": r.attempts,
        "errorMessage": r.errorMessage,
        "startedAt": _iso(r.startedAt),
        "finishedAt": _iso(r.finishedAt),
        "createdAt": _iso(r.createdAt),
        "updatedAt": _iso(r.updatedAt),
    }


def serialize_search_job(job: SearchJob, *, include_relations: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": job.id,
        "status": _enum_val(job.status),
        "stage": _enum_val(job.stage),
        "category": job.category,
        "location": job.location,
        "keywords": list(job.keywords or []),
        "leadLimit": job.leadLimit,
        "requireFacebook": job.requireFacebook,
        "requirePhone": job.requirePhone,
        "noWebsiteOnly": job.noWebsiteOnly,
        "includeUnknownWebsite": job.includeUnknownWebsite,
        "progress": job.progress,
        "totalFound": job.totalFound,
        "qualifiedCount": job.qualifiedCount,
        "errorMessage": job.errorMessage,
        "startedAt": _iso(job.startedAt),
        "completedAt": _iso(job.completedAt),
        "createdById": job.createdById,
        "createdAt": _iso(job.createdAt),
        "updatedAt": _iso(job.updatedAt),
    }
    if include_relations:
        runs = sorted(job.jobRuns or [], key=lambda r: r.createdAt, reverse=True)
        data["jobRuns"] = [serialize_job_run(r) for r in runs]
        if job.createdBy is not None:
            data["createdBy"] = {
                "id": job.createdBy.id,
                "email": job.createdBy.email,
                "name": job.createdBy.name,
                "role": _enum_val(job.createdBy.role),
            }
    return data
