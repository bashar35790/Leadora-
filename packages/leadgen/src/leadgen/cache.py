"""Fail-open Redis CacheService (website checks 24h, analytics overview 60s)."""
from __future__ import annotations

import json
import logging
from typing import Any

from redis import Redis

from .config import get_settings

logger = logging.getLogger(__name__)

CACHE_TTL_WEBSITE_CHECK = 86_400
CACHE_TTL_ANALYTICS_OVERVIEW = 60


class CacheKeys:
    @staticmethod
    def website_check(normalized_domain: str) -> str:
        return f"website-check:{normalized_domain}"

    @staticmethod
    def analytics_overview(user_id: str) -> str:
        return f"analytics:overview:{user_id}"


class CacheService:
    """Fail-open Redis JSON cache. Never raises if Redis is unavailable."""

    def __init__(self, redis_url: str | None = None, redis_client: Redis | None = None) -> None:
        self._url = redis_url or get_settings().redis_url
        self._client = redis_client

    def _get_client(self) -> Redis | None:
        if self._client is not None:
            return self._client
        if not self._url:
            return None
        try:
            self._client = Redis.from_url(
                self._url,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
            )
            return self._client
        except Exception as exc:
            logger.warning("Redis cache client initialization failed (failing open): %s", exc)
            return None

    def get(self, key: str) -> Any | None:
        client = self._get_client()
        if client is None:
            return None
        try:
            raw = client.get(key)
            if raw is None:
                return None
            return json.loads(raw)
        except Exception as exc:
            logger.warning("Redis cache GET failed for %s (failing open): %s", key, exc)
            return None

    def set(self, key: str, value: Any, ttl_seconds: int) -> bool:
        client = self._get_client()
        if client is None:
            return False
        try:
            payload = json.dumps(value, default=str)
            client.set(key, payload, ex=max(1, int(ttl_seconds)))
            return True
        except Exception as exc:
            logger.warning("Redis cache SET failed for %s (failing open): %s", key, exc)
            return False

    def delete(self, key: str) -> bool:
        client = self._get_client()
        if client is None:
            return False
        try:
            client.delete(key)
            return True
        except Exception as exc:
            logger.warning("Redis cache DEL failed for %s (failing open): %s", key, exc)
            return False


cache_service = CacheService()
