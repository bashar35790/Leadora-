"""Redis queue producer matching deterministic job IDs."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from redis import Redis

from leadgen.config import get_settings

QUEUE_DISCOVERY = "queue:discovery"
QUEUE_VERIFICATION = "queue:verification"
QUEUE_QUALIFICATION = "queue:qualification"
QUEUE_EXPORT = "queue:export"
DEDUP_SET_PREFIX = "queue:dedup:"


def build_discovery_job_id(search_job_id: str, run_number: int = 1) -> str:
    if run_number <= 1:
        return f"discover-{search_job_id}"
    return f"discover-{search_job_id}-run-{run_number}"


def build_qualification_job_id(lead_id: str) -> str:
    return f"qualify-{lead_id}"


def build_export_job_id(export_history_id: str) -> str:
    return f"export-{export_history_id}"


class RedisQueueClient:
    def __init__(self, redis_url: str | None = None, redis_client: Redis | None = None) -> None:
        self._url = redis_url or get_settings().redis_url
        self._client = redis_client

    def _get_client(self) -> Redis:
        if self._client is not None:
            return self._client
        self._client = Redis.from_url(
            self._url,
            decode_responses=True,
            socket_connect_timeout=2.0,
            socket_timeout=2.0,
        )
        return self._client

    def enqueue(self, queue_name: str, *, job_id: str, payload: dict[str, Any]) -> dict[str, str]:
        client = self._get_client()
        envelope = {
            "id": job_id,
            "traceId": str(uuid.uuid4()),
            "payload": payload,
            "attempts": 0,
            "enqueuedAt": datetime.now(timezone.utc).isoformat(),
        }
        client.rpush(queue_name, json.dumps(envelope))
        return {"jobId": job_id, "status": "QUEUED"}


queue_client = RedisQueueClient()
