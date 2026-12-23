"""Export routes: /api/v1/leads/export/csv and /api/v1/leads/export/sheets."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Body, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from leadgen.config import EnvSettings, get_settings
from leadgen.db import AppSetting, ExportHistory, Lead
from leadgen.models import LeadStatus, QualificationStatus, WebsiteStatus
from leadgen.stages.export import (
    ExportHistoryService,
    serialize_csv_header,
    serialize_csv_rows,
)

from ..audit import record_audit_log
from ..deps import CurrentUser, get_db, require_member_or_admin
from ..errors import AppError
from ..queue_client import QUEUE_EXPORT, build_export_job_id, queue_client
from .leads import _parse_bool_param, apply_lead_filters, apply_lead_sorting

router = APIRouter(prefix="/api/v1/leads/export", tags=["exports"])

MAX_FILTERED_EXPORT_LEADS = 1000
CSV_BATCH_SIZE = 200


class SheetsExportRequest(BaseModel):
    leadIds: list[str] | None = Field(default=None, min_length=1, max_length=500)
    spreadsheetId: str | None = Field(default=None, min_length=5)
    sheetName: str | None = Field(default=None, min_length=1, max_length=100)
    skipDuplicates: bool = True
    search: str | None = None
    category: str | None = None
    city: str | None = None
    minScore: int | None = Field(default=None, ge=0, le=100)
    status: LeadStatus | None = None
    websiteStatus: WebsiteStatus | None = None
    qualificationStatus: QualificationStatus | None = None
    includeUnknown: bool = False


@router.get("/csv")
def export_leads_csv(
    request: Request,
    limit: int | None = Query(default=None, ge=1, le=10000),
    leadIds: str | None = None,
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
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    parsed_ids: list[str] | None = None
    if leadIds:
        parsed_ids = []
        for raw in leadIds.split(","):
            trimmed = raw.strip()
            if trimmed:
                try:
                    parsed_ids.append(str(uuid.UUID(trimmed)))
                except ValueError as exc:
                    raise AppError("Each lead ID must be a valid UUID", 400, "VALIDATION_ERROR") from exc

    inc_unk = _parse_bool_param(includeUnknown, False)
    base = apply_lead_filters(
        select(Lead).options(selectinload(Lead.contacts), selectinload(Lead.sources)),
        created_by_id=user.id,
        search=search,
        category=category,
        city=city,
        status=status,
        qualification_status=qualificationStatus,
        min_score=minScore,
        website_status=websiteStatus,
        include_unknown=inc_unk,
        lead_ids=parsed_ids,
    )
    ordered = apply_lead_sorting(base, sortBy, sortOrder)
    if limit is not None:
        ordered = ordered.limit(limit)

    leads = list(db.scalars(ordered).all())
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="EXPORTED",
        entity_type="EXPORT",
        entity_ids=["csv-export"],
        metadata={"format": "csv", "totalLeads": len(leads)},
    )
    db.commit()

    def iter_csv():
        yield serialize_csv_header()
        for i in range(0, len(leads), CSV_BATCH_SIZE):
            yield serialize_csv_rows(leads[i : i + CSV_BATCH_SIZE])

    filename = f"dokanmela-leads-{datetime.now(timezone.utc).strftime('%Y-%m-%d')}.csv"
    return StreamingResponse(
        iter_csv(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/sheets", status_code=202)
def export_leads_to_sheets(
    request: Request,
    body: SheetsExportRequest | None = Body(default=None),
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
    settings: EnvSettings = Depends(get_settings),
):
    req_body = body or SheetsExportRequest()
    stored_row = db.get(AppSetting, "sheetsConfig")
    stored_val = stored_row.value if stored_row and isinstance(stored_row.value, dict) else {}

    spreadsheet_id = (
        (req_body.spreadsheetId or "").strip()
        or str(stored_val.get("spreadsheetId") or "").strip()
        or (settings.google_sheets_spreadsheet_id or "").strip()
    )
    if not spreadsheet_id:
        raise AppError(
            "A Google Spreadsheet ID is required; configure it in Settings first",
            400,
            "SHEETS_NOT_CONFIGURED",
        )

    sheet_name = (
        (req_body.sheetName or "").strip()
        or str(stored_val.get("defaultSheetName") or "").strip()
        or "Leads"
    )

    if req_body.leadIds:
        requested = list(dict.fromkeys(i.strip() for i in req_body.leadIds if i.strip()))
        found = set(
            db.scalars(
                select(Lead.id).where(Lead.id.in_(requested), Lead.createdById == user.id)
            ).all()
        )
        lead_ids = [lid for lid in requested if lid in found]
    else:
        stmt = apply_lead_filters(
            select(Lead.id),
            created_by_id=user.id,
            search=req_body.search,
            category=req_body.category,
            city=req_body.city,
            status=req_body.status,
            qualification_status=req_body.qualificationStatus,
            min_score=req_body.minScore,
            website_status=req_body.websiteStatus,
            include_unknown=req_body.includeUnknown,
        ).order_by(Lead.totalScore.desc(), Lead.id.asc()).limit(MAX_FILTERED_EXPORT_LEADS)
        lead_ids = list(db.scalars(stmt).all())

    if not lead_ids:
        raise AppError("No matching leads found for Google Sheets export", 400, "NO_MATCHING_LEADS")

    history = ExportHistoryService(db).create_pending_export(
        spreadsheet_id=spreadsheet_id,
        sheet_name=sheet_name,
        created_by_id=user.id,
    )
    db.flush()

    det_id = build_export_job_id(history.id)
    try:
        enqueued = queue_client.enqueue(
            QUEUE_EXPORT,
            job_id=det_id,
            payload={
                "exportHistoryId": history.id,
                "spreadsheetId": spreadsheet_id,
                "sheetName": sheet_name,
                "leadIds": lead_ids,
                "requestedBy": user.id,
                "skipDuplicates": req_body.skipDuplicates,
            },
        )
    except Exception as exc:
        db.rollback()
        raise AppError(
            "Export queue is unavailable; the Google Sheets export was not queued",
            503,
            "QUEUE_UNAVAILABLE",
        ) from exc

    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="EXPORTED",
        entity_type="EXPORT",
        entity_ids=[history.id],
        metadata={
            "format": "sheets",
            "spreadsheetId": spreadsheet_id,
            "sheetName": sheet_name,
            "totalLeads": len(lead_ids),
        },
    )
    db.commit()

    return {
        "success": True,
        "data": {
            "exportHistoryId": history.id,
            "spreadsheetId": spreadsheet_id,
            "sheetName": sheet_name,
            "totalLeads": len(lead_ids),
            "jobId": enqueued["jobId"],
            "status": enqueued["status"],
        },
    }
