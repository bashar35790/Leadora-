"""Google Sheets export job processor."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from leadgen.adapters.sheets import SheetsExportService
from leadgen.config import EnvSettings, get_settings
from leadgen.db import ActivityLog, ExportHistory, Lead, User, new_uuid
from leadgen.stages.export import ExportHistoryService


class ExportProcessor:
    def __init__(
        self,
        session: Session,
        *,
        settings: EnvSettings | None = None,
        sheets_service: SheetsExportService | None = None,
    ) -> None:
        self.session = session
        self.settings = settings or get_settings()
        self.sheets_service = sheets_service or SheetsExportService(settings=self.settings)
        self.history_service = ExportHistoryService(session)

    def process(self, payload: dict[str, Any]) -> dict[str, Any]:
        export_history_id = str(payload.get("exportHistoryId") or "").strip()
        if not export_history_id:
            raise ValueError("exportHistoryId is required")

        history = self.session.get(ExportHistory, export_history_id)
        if history is None:
            raise ValueError(f"ExportHistory not found: {export_history_id}")

        spreadsheet_id = str(payload.get("spreadsheetId") or history.spreadsheetId).strip()
        sheet_name = str(payload.get("sheetName") or history.sheetName).strip()
        requested_by = str(payload.get("requestedBy") or history.createdById).strip()
        ordered_ids = list(dict.fromkeys(str(i).strip() for i in (payload.get("leadIds") or []) if str(i).strip()))

        leads = (
            list(
                self.session.scalars(
                    select(Lead)
                    .options(selectinload(Lead.contacts), selectinload(Lead.sources))
                    .where(Lead.id.in_(ordered_ids), Lead.createdById == history.createdById)
                ).all()
            )
            if ordered_ids
            else []
        )
        by_id = {l.id: l for l in leads}
        ordered_leads = [by_id[lid] for lid in ordered_ids if lid in by_id]

        outcome = self.history_service.execute_tracked_sheets_export(
            export_id=export_history_id,
            spreadsheet_id=spreadsheet_id,
            sheet_name=sheet_name,
            leads=ordered_leads,
            sheets_service=self.sheets_service,
            skip_duplicates=bool(payload.get("skipDuplicates", True)),
            now=datetime.now(timezone.utc),
        )

        if outcome["totalExported"] > 0:
            actor_id = requested_by if self.session.get(User, requested_by) else None
            self.session.add(
                ActivityLog(
                    id=new_uuid(),
                    userId=actor_id,
                    action="LEADS_EXPORTED",
                    entityType="EXPORT",
                    entityId=export_history_id,
                    metadata_={
                        "spreadsheetId": spreadsheet_id,
                        "sheetName": sheet_name,
                        "totalExported": outcome["totalExported"],
                        "skippedCount": len(outcome["skippedLeadIds"]),
                    },
                )
            )
        self.session.commit()
        return {
            "exportHistoryId": export_history_id,
            "spreadsheetId": spreadsheet_id,
            "sheetName": sheet_name,
            **outcome,
        }
