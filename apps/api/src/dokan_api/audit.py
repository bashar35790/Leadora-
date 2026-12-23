"""Audit logger helper writing sensitive mutations to ActivityLog."""
from __future__ import annotations

from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from leadgen.db import ActivityLog, new_uuid


def normalize_client_ip(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for")
    raw = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else None)
    if not raw:
        return None
    return raw[len("::ffff:") :] if raw.startswith("::ffff:") else raw


def record_audit_log(
    db: Session,
    *,
    request: Request,
    user_id: str | None,
    action: str,
    entity_type: str,
    entity_ids: list[str],
    metadata: dict[str, Any] | None = None,
) -> None:
    ip = normalize_client_ip(request)
    unique_ids = list(dict.fromkeys(eid for eid in entity_ids if eid))
    for eid in unique_ids:
        db.add(
            ActivityLog(
                id=new_uuid(),
                userId=user_id,
                action=action,
                entityType=entity_type,
                entityId=eid,
                metadata_=metadata,
                ipAddress=ip,
            )
        )
    db.flush()
