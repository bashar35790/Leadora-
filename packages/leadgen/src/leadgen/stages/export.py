"""CSV (14-column RFC 4180 + formula neutralization) and tracked Google Sheets exporter."""
from __future__ import annotations

import csv
import io
import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..adapters.sheets import LEAD_EXPORT_HEADERS, SheetsExportService
from ..db import ExportHistory, ExportLeadItem, Lead, LeadContact, LeadSource, new_uuid
from ..models import ContactType, VerificationStatus

CSV_EXPORT_HEADERS = LEAD_EXPORT_HEADERS
CSV_LINE_ENDING = "\r\n"
_FORMULA_PREFIX_RE = re.compile(r"^[=+\-@\t\r]")


def sanitize_csv_cell(value: Any) -> str:
    if value is None:
        return ""
    text = value.isoformat() if isinstance(value, datetime) else str(value)
    if _FORMULA_PREFIX_RE.match(text):
        text = f"'{text}"
    return text


def _select_preferred_contact(contacts: list[LeadContact], ctype: ContactType) -> str:
    cands = [
        c for c in contacts if c.type == ctype and c.verificationStatus != VerificationStatus.INVALID
    ]
    if not cands:
        return ""
    cands.sort(
        key=lambda c: (
            1 if c.verificationStatus == VerificationStatus.VERIFIED else 0,
            c.extractedAt,
        ),
        reverse=True,
    )
    return cands[0].value


def _verification_summary(contacts: list[LeadContact]) -> str:
    statuses = {c.verificationStatus for c in contacts}
    if VerificationStatus.VERIFIED in statuses:
        return VerificationStatus.VERIFIED.value
    if VerificationStatus.UNVERIFIED in statuses:
        return VerificationStatus.UNVERIFIED.value
    if VerificationStatus.INVALID in statuses:
        return VerificationStatus.INVALID.value
    return VerificationStatus.NOT_FOUND.value


def _primary_source_url(lead: Lead) -> str:
    sources = sorted(lead.sources or [], key=lambda s: s.collectedAt, reverse=True)
    for src in sources:
        if src.sourceUrl and src.sourceUrl.strip():
            return src.sourceUrl.strip()
    return lead.facebookUrl or lead.websiteUrl or ""


def map_lead_to_export_row(lead: Lead) -> list[Any]:
    contacts = list(lead.contacts or [])
    phone = _select_preferred_contact(contacts, ContactType.PHONE) or lead.normalizedPhone or ""
    email = _select_preferred_contact(contacts, ContactType.EMAIL)
    whatsapp = _select_preferred_contact(contacts, ContactType.WHATSAPP)
    ws = lead.websiteStatus.value if hasattr(lead.websiteStatus, "value") else str(lead.websiteStatus)
    ls = lead.status.value if hasattr(lead.status, "value") else str(lead.status)
    collected = lead.createdAt.isoformat() if isinstance(lead.createdAt, datetime) else str(lead.createdAt)
    return [
        lead.businessName,
        lead.category,
        lead.location,
        lead.facebookUrl or "",
        lead.websiteUrl or "",
        ws,
        phone,
        email,
        whatsapp,
        lead.totalScore,
        ls,
        _primary_source_url(lead),
        _verification_summary(contacts),
        collected,
    ]


def serialize_csv_header() -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator=CSV_LINE_ENDING)
    writer.writerow([sanitize_csv_cell(h) for h in CSV_EXPORT_HEADERS])
    return buf.getvalue()


def serialize_csv_rows(leads: list[Lead]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator=CSV_LINE_ENDING)
    for lead in leads:
        writer.writerow([sanitize_csv_cell(cell) for cell in map_lead_to_export_row(lead)])
    return buf.getvalue()


class ExportHistoryService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def create_pending_export(
        self, *, spreadsheet_id: str, sheet_name: str, created_by_id: str
    ) -> ExportHistory:
        row = ExportHistory(
            id=new_uuid(),
            spreadsheetId=spreadsheet_id.strip(),
            sheetName=sheet_name.strip() or "Leads",
            totalExported=0,
            createdById=created_by_id,
        )
        self.session.add(row)
        self.session.flush()
        return row

    def execute_tracked_sheets_export(
        self,
        *,
        export_id: str,
        spreadsheet_id: str,
        sheet_name: str,
        leads: list[Lead],
        sheets_service: SheetsExportService,
        skip_duplicates: bool = True,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        dt = now or datetime.now(timezone.utc)
        already_exported_ids: set[str] = set()
        if skip_duplicates and leads:
            lead_ids = [l.id for l in leads]
            rows = self.session.scalars(
                select(ExportLeadItem.leadId)
                .join(ExportHistory, ExportHistory.id == ExportLeadItem.exportId)
                .where(
                    ExportHistory.spreadsheetId == spreadsheet_id.strip(),
                    ExportHistory.sheetName == sheet_name.strip(),
                    ExportLeadItem.leadId.in_(lead_ids),
                )
            ).all()
            already_exported_ids = set(rows)

        to_export = [l for l in leads if l.id not in already_exported_ids]
        skipped_ids = [l.id for l in leads if l.id in already_exported_ids]

        sheets_result: dict[str, Any] | None = None
        if to_export:
            rows_data = [map_lead_to_export_row(l) for l in to_export]
            sheets_result = sheets_service.append_rows(
                spreadsheet_id, rows_data, sheet_name=sheet_name
            )
            for l in to_export:
                self.session.add(
                    ExportLeadItem(
                        id=new_uuid(),
                        exportId=export_id,
                        leadId=l.id,
                        exportedAt=dt,
                    )
                )

        history = self.session.get(ExportHistory, export_id)
        if history is not None:
            history.totalExported = len(to_export)
        self.session.flush()

        return {
            "totalExported": len(to_export),
            "exportedLeadIds": [l.id for l in to_export],
            "skippedLeadIds": skipped_ids,
            "sheetsResult": sheets_result,
        }
