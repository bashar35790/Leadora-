"""BudgetGuard (ported from lead-generation) and ProviderQuota (Redis + AppSetting fallback)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from redis import Redis
from sqlalchemy.orm import Session

from .config import BudgetConfig, EnvSettings, get_settings
from .db import AppSetting

DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS = 3600


class BudgetExceeded(Exception):
    pass


class BudgetGuard:
    """Stops API calls at the per-run cap, free monthly allowance, or paid budget."""

    def __init__(self, cfg: BudgetConfig, requests_month: int = 0) -> None:
        self.cfg = cfg
        self.requests_month = requests_month
        self.requests = 0

    @property
    def run_cost(self) -> float:
        return self.requests * self.cfg.est_cost_per_request_usd

    @property
    def run_billable_requests(self) -> int:
        free = self.cfg.free_requests_per_month
        before = max(0, self.requests_month - free)
        after = max(0, self.requests_month + self.requests - free)
        return after - before

    def check(self) -> None:
        if self.requests >= self.cfg.max_requests_per_run:
            raise BudgetExceeded(f"per-run request cap reached ({self.cfg.max_requests_per_run})")
        total = self.requests_month + self.requests + 1
        billable = max(0, total - self.cfg.free_requests_per_month)
        projected = billable * self.cfg.est_cost_per_request_usd
        if projected > self.cfg.monthly_budget_usd:
            raise BudgetExceeded(
                f"monthly budget cap would be exceeded (${self.cfg.monthly_budget_usd:.2f} "
                f"paid after {self.cfg.free_requests_per_month} free requests/month)"
            )

    def record(self) -> None:
        self.requests += 1


def quota_limit_env_name(provider: str) -> str:
    normalized = provider.strip().upper().replace(" ", "_").replace("-", "_")
    mapping = {
        "GOOGLE_PLACES": "PLACES_DAILY_LIMIT",
        "PLACES": "PLACES_DAILY_LIMIT",
        "PLACES_VERIFY": "PLACES_DAILY_LIMIT",
        "BRAVE": "BRAVE_DAILY_LIMIT",
        "BRAVE_SEARCH": "BRAVE_DAILY_LIMIT",
        "OSM": "OSM_DAILY_LIMIT",
        "OSM_OVERPASS": "OSM_DAILY_LIMIT",
        "OVERPASS": "OSM_DAILY_LIMIT",
        "GEMINI": "GEMINI_DAILY_LIMIT",
        "GROK": "GROK_DAILY_LIMIT",
        "XAI": "GROK_DAILY_LIMIT",
        "OPENAI_COMPAT": "OPENAI_COMPAT_DAILY_LIMIT",
        "OPENAI_COMPATIBLE": "OPENAI_COMPAT_DAILY_LIMIT",
    }
    return mapping.get(normalized, f"{normalized}_DAILY_LIMIT")


def _day_stamp(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")


def _seconds_until_day_end(dt: datetime) -> int:
    utc_dt = dt.astimezone(timezone.utc)
    end = (utc_dt + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(60, int((end - utc_dt).total_seconds()))


def _parse_stored_count(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and value >= 0:
        return int(value)
    if isinstance(value, str):
        try:
            parsed = int(value.strip())
            return parsed if parsed >= 0 else None
        except ValueError:
            return None
    if isinstance(value, dict) and isinstance(value.get("count"), (int, float)):
        return max(0, int(value["count"]))
    return None


def _parse_stored_timestamp_ms(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    if isinstance(value, str):
        try:
            num = float(value.strip())
            return num if num > 0 else None
        except ValueError:
            try:
                return datetime.fromisoformat(value.strip().replace("Z", "+00:00")).timestamp() * 1000
            except ValueError:
                return None
    if isinstance(value, dict) and isinstance(value.get("until"), (int, float)):
        return float(value["until"])
    return None


@dataclass
class ProviderQuotaStatus:
    provider: str
    day: str
    limit: int | None
    used: int | None
    remaining: int | None
    exhausted: bool
    available: bool
    reason: str  # OK | EXHAUSTED | UNAVAILABLE
    allowed: bool = True


class ProviderQuota:
    """Daily provider quotas and AI cooldown markers backed by Redis + AppSetting fallback."""

    def __init__(
        self,
        session: Session | None = None,
        redis_client: Redis | None = None,
        settings: EnvSettings | None = None,
    ) -> None:
        self.session = session
        self.settings = settings or get_settings()
        if redis_client is not None:
            self.redis: Redis | None = redis_client
        elif self.settings.redis_url:
            try:
                self.redis = Redis.from_url(
                    self.settings.redis_url,
                    decode_responses=True,
                    socket_connect_timeout=1.5,
                    socket_timeout=1.5,
                )
            except Exception:
                self.redis = None
        else:
            self.redis = None

    @staticmethod
    def daily_key(provider: str, now: datetime | None = None) -> str:
        dt = now or datetime.now(timezone.utc)
        return f"quota:{provider}:{_day_stamp(dt)}"

    @staticmethod
    def cooldown_key(provider: str) -> str:
        return f"cooldown:{provider}"

    @staticmethod
    def app_setting_key(provider: str, now: datetime | None = None) -> str:
        dt = now or datetime.now(timezone.utc)
        return f"providerQuota:{provider}:{_day_stamp(dt)}"

    @staticmethod
    def cooldown_setting_key(provider: str) -> str:
        return f"providerCooldown:{provider}"

    def get_limit(self, provider: str) -> int | None:
        env_var = quota_limit_env_name(provider)
        mapping = {
            "PLACES_DAILY_LIMIT": self.settings.places_daily_limit,
            "BRAVE_DAILY_LIMIT": self.settings.brave_daily_limit,
            "OSM_DAILY_LIMIT": self.settings.osm_daily_limit,
            "GEMINI_DAILY_LIMIT": self.settings.gemini_daily_limit,
            "GROK_DAILY_LIMIT": self.settings.grok_daily_limit,
            "OPENAI_COMPAT_DAILY_LIMIT": self.settings.openai_compat_daily_limit,
        }
        return mapping.get(env_var)

    def get_cooldown_seconds(self) -> int:
        val = self.settings.ai_provider_cooldown_seconds
        return val if val > 0 else DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS

    def _read_app_setting(self, key: str) -> tuple[bool, Any]:
        if self.session is None:
            return False, None
        try:
            row = self.session.get(AppSetting, key)
            return True, row.value if row is not None else None
        except Exception:
            return False, None

    def _write_app_setting(self, key: str, value: Any) -> bool:
        if self.session is None:
            return False
        try:
            row = self.session.get(AppSetting, key)
            if row is None:
                self.session.add(AppSetting(key=key, value=value))
            else:
                row.value = value
            self.session.flush()
            return True
        except Exception:
            return False

    def get_usage(self, provider: str, now: datetime | None = None) -> int | None:
        dt = now or datetime.now(timezone.utc)
        if self.redis is not None:
            try:
                raw = self.redis.get(self.daily_key(provider, dt))
                return _parse_stored_count(raw) or 0
            except Exception:
                pass

        ok, val = self._read_app_setting(self.app_setting_key(provider, dt))
        if not ok:
            return None
        return _parse_stored_count(val) or 0

    def check(self, provider: str, now: datetime | None = None) -> ProviderQuotaStatus:
        dt = now or datetime.now(timezone.utc)
        limit = self.get_limit(provider)
        day = _day_stamp(dt)
        used = self.get_usage(provider, dt)

        if used is None:
            return ProviderQuotaStatus(
                provider=provider,
                day=day,
                limit=limit,
                used=None,
                remaining=None,
                exhausted=True,
                available=False,
                reason="UNAVAILABLE",
                allowed=False,
            )

        if limit is None:
            return ProviderQuotaStatus(
                provider=provider,
                day=day,
                limit=None,
                used=used,
                remaining=None,
                exhausted=False,
                available=True,
                reason="OK",
                allowed=True,
            )

        remaining = max(limit - used, 0)
        exhausted = used >= limit
        return ProviderQuotaStatus(
            provider=provider,
            day=day,
            limit=limit,
            used=used,
            remaining=remaining,
            exhausted=exhausted,
            available=True,
            reason="EXHAUSTED" if exhausted else "OK",
            allowed=not exhausted,
        )

    def is_exhausted(self, provider: str, now: datetime | None = None) -> bool:
        return self.check(provider, now).exhausted

    def increment(self, provider: str, amount: int = 1, now: datetime | None = None) -> int | None:
        if amount <= 0:
            raise ValueError("Quota increment amount must be positive")
        dt = now or datetime.now(timezone.utc)
        key = self.daily_key(provider, dt)

        if self.redis is not None:
            try:
                nxt = int(self.redis.incrby(key, amount))
                if nxt == amount:
                    self.redis.expire(key, _seconds_until_day_end(dt))
                return nxt
            except Exception:
                pass

        setting_key = self.app_setting_key(provider, dt)
        _, current_val = self._read_app_setting(setting_key)
        nxt = (_parse_stored_count(current_val) or 0) + amount
        persisted = self._write_app_setting(setting_key, {"count": nxt, "day": _day_stamp(dt)})
        return nxt if persisted else None

    def consume(self, provider: str, now: datetime | None = None) -> ProviderQuotaStatus:
        dt = now or datetime.now(timezone.utc)
        status = self.check(provider, dt)
        if not status.available:
            return status
        if status.limit is None:
            return status
        if status.exhausted:
            return ProviderQuotaStatus(**{**status.__dict__, "allowed": False})

        nxt = self.increment(provider, 1, dt)
        if nxt is None:
            return ProviderQuotaStatus(
                provider=provider,
                day=status.day,
                limit=status.limit,
                used=status.used,
                remaining=status.remaining,
                exhausted=True,
                available=False,
                reason="UNAVAILABLE",
                allowed=False,
            )

        exhausted = nxt >= status.limit
        allowed = nxt <= status.limit
        return ProviderQuotaStatus(
            provider=provider,
            day=status.day,
            limit=status.limit,
            used=nxt,
            remaining=max(status.limit - nxt, 0),
            exhausted=exhausted,
            available=True,
            reason="OK" if allowed else "EXHAUSTED",
            allowed=allowed,
        )

    def set_cooldown(
        self, provider: str, seconds: int | None = None, now: datetime | None = None
    ) -> bool:
        dt = now or datetime.now(timezone.utc)
        ttl = max(1, int(seconds if seconds is not None else self.get_cooldown_seconds()))
        until_ms = dt.timestamp() * 1000 + ttl * 1000
        key = self.cooldown_key(provider)
        if self.redis is not None:
            try:
                self.redis.set(key, str(int(until_ms)), ex=ttl)
                return True
            except Exception:
                pass
        return self._write_app_setting(self.cooldown_setting_key(provider), {"until": int(until_ms)})

    def is_in_cooldown(self, provider: str, now: datetime | None = None) -> bool:
        dt = now or datetime.now(timezone.utc)
        now_ms = dt.timestamp() * 1000
        until_ms: float | None = None

        if self.redis is not None:
            try:
                raw = self.redis.get(self.cooldown_key(provider))
                until_ms = _parse_stored_timestamp_ms(raw)
            except Exception:
                until_ms = None

        if until_ms is None:
            _, val = self._read_app_setting(self.cooldown_setting_key(provider))
            until_ms = _parse_stored_timestamp_ms(val)

        return until_ms is not None and until_ms > now_ms

    def clear_cooldown(self, provider: str) -> None:
        if self.redis is not None:
            try:
                self.redis.delete(self.cooldown_key(provider))
            except Exception:
                pass
        self._write_app_setting(self.cooldown_setting_key(provider), None)
