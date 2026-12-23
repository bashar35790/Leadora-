"""Lead management, qualification trigger, notes, and activity routes: /api/v1/leads/*."""
from __future__ import annotations

import math
import uuid
from typing import Literal

from fastapi import APIRouter, Body, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import Select, delete, func, or_, select
from sqlalchemy.orm import Session, selectinload

from leadgen.cache import CacheKeys, cache_service
from leadgen.db import ActivityLog, Lead, LeadNote, new_uuid
from leadgen.models import LeadStatus, OutreachLanguage, QualificationStatus, WebsiteStatus

from ..audit import record_audit_log
from ..deps import CurrentUser, get_current_user, get_db, require_member_or_admin
from ..errors import AppError
from ..queue_client import QUEUE_QUALIFICATION, build_qualification_job_id, queue_client
from ..serializers import serialize_activity, serialize_lead, serialize_note

router = APIRouter(prefix="/api/v1/leads", tags=["leads"])


class UpdateLeadStatusRequest(BaseModel):
    status: LeadStatus


class BulkUpdateLeadStatusRequest(BaseModel):
    leadIds: list[str] = Field(min_length=1, max_length=500)
    status: LeadStatus


class BulkDeleteLeadsRequest(BaseModel):
    leadIds: list[str] | None = Field(default=None, max_length=500)


class CreateLeadNoteRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class QualifyLeadRequest(BaseModel):
    outreachLanguage: OutreachLanguage | None = None
    force: bool = False


def _validate_uuid(raw_id: str, label: str = "Lead ID") -> str:
    try:
        return str(uuid.UUID(raw_id))
    except ValueError as exc:
        raise AppError(f"{label} must be a valid UUID", 400, "VALIDATION_ERROR") from exc


def _parse_bool_param(val: str | bool | None, default: bool = False) -> bool:
    if isinstance(val, bool):
        return val
    if val is None:
        return default
    return val.strip().lower() in {"true", "1", "yes", "on"}


def apply_lead_filters(
    stmt: Select,
    *,
    created_by_id: str,
    search: str | None = None,
    category: str | None = None,
    city: str | None = None,
    status: LeadStatus | None = None,
    qualification_status: QualificationStatus | None = None,
    min_score: int | None = None,
    website_status: WebsiteStatus | None = None,
    include_unknown: bool = False,
    lead_ids: list[str] | None = None,
) -> Select:
    stmt = stmt.where(Lead.createdById == created_by_id)
    if lead_ids:
        stmt = stmt.where(Lead.id.in_(lead_ids))
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Lead.businessName.ilike(term),
                Lead.normalizedName.ilike(term),
                Lead.category.ilike(term),
                Lead.city.ilike(term),
                Lead.location.ilike(term),
                Lead.normalizedPhone.ilike(term),
                Lead.facebookUrl.ilike(term),
            )
        )
    if category and category.strip():
        stmt = stmt.where(func.lower(Lead.category) == category.strip().lower())
    if city and city.strip():
        stmt = stmt.where(func.lower(Lead.city) == city.strip().lower())
    if status is not None:
        stmt = stmt.where(Lead.status == status)
    if qualification_status is not None:
        stmt = stmt.where(Lead.qualificationStatus == qualification_status)
    if min_score is not None:
        stmt = stmt.where(Lead.totalScore >= min_score)

    if website_status is not None:
        if website_status == WebsiteStatus.NO_WEBSITE_FOUND and include_unknown:
            stmt = stmt.where(Lead.websiteStatus.in_([WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]))
        else:
            stmt = stmt.where(Lead.websiteStatus == website_status)
    elif include_unknown:
        stmt = stmt.where(Lead.websiteStatus.in_([WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]))

    return stmt


def apply_lead_sorting(
    stmt: Select,
    sort_by: Literal["totalScore", "createdAt", "businessName", "status"] = "totalScore",
    sort_order: Literal["asc", "desc"] = "desc",
) -> Select:
    col_map = {
        "totalScore": Lead.totalScore,
        "createdAt": Lead.createdAt,
        "businessName": Lead.businessName,
        "status": Lead.status,
    }
    col = col_map.get(sort_by, Lead.totalScore)
    primary = col.asc() if sort_order == "asc" else col.desc()
    return stmt.order_by(primary, Lead.id.asc())


@router.get("")
def list_leads(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=25, ge=1, le=100),
    search: str | None = None,
    category: str | None = None,
    city: str | None = None,
    minScore: int | None = Query(default=None, ge=0, le=100),
    status: LeadStatus | None = None,
    qualificationStatus: QualificationStatus | None = None,
    websiteStatus: WebsiteStatus | None = None,
    includeUnknown: str | None = None,
    sortBy: Literal["totalScore", "createdAt", "businessName", "status"] = "totalScore",
    sortOrder: Literal["asc", "desc"] = "desc",
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    inc_unk = _parse_bool_param(includeUnknown, False)
    base = apply_lead_filters(
        select(Lead),
        created_by_id=user.id,
        search=search,
        category=category,
        city=city,
        status=status,
        qualification_status=qualificationStatus,
        min_score=minScore,
        website_status=websiteStatus,
        include_unknown=inc_unk,
    )
    count_stmt = apply_lead_filters(
        select(func.count()).select_from(Lead),
        created_by_id=user.id,
        search=search,
        category=category,
        city=city,
        status=status,
        qualification_status=qualificationStatus,
        min_score=minScore,
        website_status=websiteStatus,
        include_unknown=inc_unk,
    )
    total = db.scalar(count_stmt) or 0
    rows = list(
        db.scalars(
            apply_lead_sorting(base, sortBy, sortOrder)
            .offset((page - 1) * limit)
            .limit(limit)
        ).all()
    )
    total_pages = math.ceil(total / limit) if limit else 0
    return {
        "success": True,
        "data": {
            "leads": [serialize_lead(l) for l in rows],
            "pagination": {
                "total": total,
                "page": page,
                "limit": limit,
                "totalPages": total_pages,
                "hasNextPage": page < total_pages,
                "hasPrevPage": page > 1,
            },
        },
    }


@router.delete("")
def delete_all_leads(
    request: Request,
    body: BulkDeleteLeadsRequest | None = Body(default=None),
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    requested_ids = (
        [_validate_uuid(i) for i in dict.fromkeys(body.leadIds)]
        if body and body.leadIds
        else None
    )
    stmt = delete(Lead).where(Lead.createdById == user.id)
    if requested_ids:
        stmt = stmt.where(Lead.id.in_(requested_ids))
    res = db.execute(stmt)
    deleted_count = res.rowcount or 0
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="LEAD_DELETED",
        entity_type="LEAD",
        entity_ids=requested_ids if requested_ids else [user.id],
        metadata={"scope": "SELECTED" if requested_ids else "ALL", "deletedCount": deleted_count},
    )
    db.commit()
    cache_service.delete(CacheKeys.analytics_overview(user.id))
    return {"success": True, "data": {"deletedCount": deleted_count}}


@router.patch("/bulk")
def bulk_update_lead_status(
    body: BulkUpdateLeadStatusRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lead_ids = [_validate_uuid(i) for i in dict.fromkeys(body.leadIds)]
    existing_leads = list(
        db.scalars(
            select(Lead).where(Lead.id.in_(lead_ids), Lead.createdById == user.id)
        ).all()
    )
    existing_ids = {l.id for l in existing_leads}
    missing_ids = [lid for lid in lead_ids if lid not in existing_ids]
    for lead in existing_leads:
        lead.status = body.status

    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="STATUS_UPDATED",
        entity_type="LEAD",
        entity_ids=list(existing_ids),
        metadata={
            "to": body.status.value,
            "bulk": True,
            "requestedCount": len(lead_ids),
            "updatedCount": len(existing_ids),
        },
    )
    db.commit()
    return {
        "success": True,
        "data": {
            "status": body.status.value,
            "requestedCount": len(lead_ids),
            "updatedCount": len(existing_ids),
            "missingIds": missing_ids,
        },
    }


@router.get("/{lead_id}")
def get_lead(
    lead_id: str,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(
        select(Lead)
        .options(
            selectinload(Lead.contacts),
            selectinload(Lead.sources),
            selectinload(Lead.scoreBreakdown),
            selectinload(Lead.aiQualification),
            selectinload(Lead.notes).selectinload(LeadNote.user),
        )
        .where(Lead.id == valid_id, Lead.createdById == user.id)
    )
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")
    return {"success": True, "data": {"lead": serialize_lead(lead, include_relations=True)}}


@router.patch("/{lead_id}")
def update_lead_status(
    lead_id: str,
    body: UpdateLeadStatusRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(select(Lead).where(Lead.id == valid_id, Lead.createdById == user.id))
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")
    prev_status = lead.status.value if hasattr(lead.status, "value") else str(lead.status)
    lead.status = body.status
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="STATUS_UPDATED",
        entity_type="LEAD",
        entity_ids=[lead.id],
        metadata={"from": prev_status, "to": body.status.value},
    )
    db.commit()
    return {"success": True, "data": {"lead": serialize_lead(lead)}}


@router.delete("/{lead_id}")
def delete_lead(
    lead_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    res = db.execute(delete(Lead).where(Lead.id == valid_id, Lead.createdById == user.id))
    if (res.rowcount or 0) == 0:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="LEAD_DELETED",
        entity_type="LEAD",
        entity_ids=[valid_id],
        metadata={"scope": "SINGLE", "deletedCount": 1},
    )
    db.commit()
    cache_service.delete(CacheKeys.analytics_overview(user.id))
    return {"success": True, "data": {"deletedCount": 1, "leadId": valid_id}}


@router.post("/{lead_id}/qualify", status_code=202)
def qualify_lead(
    lead_id: str,
    body: QualifyLeadRequest | None = Body(default=None),
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(select(Lead).where(Lead.id == valid_id, Lead.createdById == user.id))
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")

    det_id = build_qualification_job_id(lead.id)
    payload = {
        "leadId": lead.id,
        "outreachLanguage": body.outreachLanguage if body else None,
        "force": body.force if body else False,
        "requestedBy": user.id,
    }
    try:
        enqueued = queue_client.enqueue(QUEUE_QUALIFICATION, job_id=det_id, payload=payload)
    except Exception as exc:
        raise AppError("Qualification queue is unavailable", 503, "QUEUE_UNAVAILABLE") from exc
    return {"success": True, "data": enqueued}


@router.get("/{lead_id}/notes")
def list_lead_notes(
    lead_id: str,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(select(Lead.id).where(Lead.id == valid_id, Lead.createdById == user.id))
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")
    notes = list(
        db.scalars(
            select(LeadNote)
            .options(selectinload(LeadNote.user))
            .where(LeadNote.leadId == valid_id)
            .order_by(LeadNote.createdAt.desc())
        ).all()
    )
    return {"success": True, "data": {"notes": [serialize_note(n) for n in notes]}}


@router.post("/{lead_id}/notes", status_code=201)
def create_lead_note(
    lead_id: str,
    body: CreateLeadNoteRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(select(Lead.id).where(Lead.id == valid_id, Lead.createdById == user.id))
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")

    note = LeadNote(
        id=new_uuid(),
        leadId=valid_id,
        userId=user.id,
        text=body.text.strip(),
    )
    db.add(note)
    db.flush()
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="NOTE_CREATED",
        entity_type="LEAD",
        entity_ids=[valid_id],
        metadata={"noteId": note.id},
    )
    db.commit()
    db.refresh(note)
    loaded = db.scalar(
        select(LeadNote).options(selectinload(LeadNote.user)).where(LeadNote.id == note.id)
    )
    return {"success": True, "data": {"note": serialize_note(loaded or note)}}


@router.get("/{lead_id}/activity")
def list_lead_activity(
    lead_id: str,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(lead_id)
    lead = db.scalar(select(Lead.id).where(Lead.id == valid_id, Lead.createdById == user.id))
    if lead is None:
        raise AppError("Lead not found", 404, "LEAD_NOT_FOUND")
    activities = list(
        db.scalars(
            select(ActivityLog)
            .options(selectinload(ActivityLog.user))
            .where(ActivityLog.entityType == "LEAD", ActivityLog.entityId == valid_id)
            .order_by(ActivityLog.createdAt.asc())
        ).all()
    )
    return {"success": True, "data": {"activities": [serialize_activity(a) for a in activities]}}
