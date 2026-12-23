"""Environment and YAML configuration loading for DokanMela Lead Finder."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field, model_validator

from .themes import THEMES

DHAKA_AREA_LABELS = [
    "Mirpur", "Pallabi", "Uttara", "Dhanmondi", "Mohammadpur", "Gulshan", "Banani",
    "Baridhara", "Badda", "Rampura", "Khilgaon", "Motijheel", "Paltan", "Kotwali",
    "Lalbagh", "Hazaribagh", "Jatrabari", "Demra", "Tejgaon", "Farmgate", "Mohakhali",
    "Bashundhara", "Shyamoli", "Agargaon", "Savar", "Ashulia", "Keraniganj", "Tongi",
    "Khilkhet", "Nikunja", "Cantonment", "Shahbagh", "Azimpur", "Kalabagan",
    "Banasree", "Aftabnagar", "Kamrangirchar", "Sutrapur", "Wari", "Gendaria",
    "Shantinagar", "Mugda", "Narinda", "Jurain", "Bimanbandar", "Narayanganj",
]


def _parse_bool(value: str | bool | None, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    return value.strip().lower() in {"true", "1", "yes", "on"}


def _parse_int(value: str | int | None, default: int | None = None) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if value is None:
        return default
    stripped = str(value).strip()
    if not stripped:
        return default
    return int(stripped)


def load_dotenv_file(env_path: Path | None = None) -> None:
    """Load key=value pairs from .env into os.environ without overwriting existing vars."""
    candidates: list[Path] = []
    if env_path is not None:
        candidates.append(env_path)
    else:
        cwd = Path.cwd()
        candidates.extend([
            cwd / ".env",
            cwd.parent / ".env",
            cwd.parent.parent / ".env",
            Path(__file__).resolve().parents[4] / ".env",
        ])

    for path in candidates:
        if not path.is_file():
            continue
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip()
            if not key or key in os.environ:
                continue
            val = val.strip()
            if len(val) >= 2 and ((val[0] == val[-1] == '"') or (val[0] == val[-1] == "'")):
                val = val[1:-1]
            os.environ[key] = val
        break


class EnvSettings(BaseModel):
    """Runtime environment settings shared by API, Worker, and LeadGen core."""

    node_env: Literal["development", "production", "test"] = "development"
    api_port: int = 5000
    database_url: str = "postgresql://postgres:postgres@localhost:5432/dokanmela?schema=public"
    test_database_url: str | None = None
    redis_url: str = "redis://localhost:6379"
    jwt_secret: str = "default-jwt-secret-key-replace-in-production-min-32-chars"
    jwt_expires_in: str = "7d"

    allowed_origins: str = "http://localhost:3000,http://localhost:5000"
    frontend_url: str | None = None

    seed_admin_email: str = "admin@dokanmela.local"
    seed_admin_password: str = "change-me-in-production"

    use_mock_providers: bool = True
    enable_browser_inspection: bool = False
    overture_enabled: bool = False
    overture_release: str = "latest"

    ai_provider_order: str = "gemini,grok"
    ai_provider_cooldown_seconds: int = 3600
    ai_call_delay_ms: int = 1000

    gemini_api_key: str | None = None
    gemini_model: str | None = None
    gemini_daily_limit: int | None = None

    xai_api_key: str | None = None
    xai_model: str | None = None
    xai_base_url: str = "https://api.x.ai/v1"
    grok_daily_limit: int | None = None

    openai_compat_name: str | None = None
    openai_compat_base_url: str | None = None
    openai_compat_api_key: str | None = None
    openai_compat_model: str | None = None
    openai_compat_daily_limit: int | None = None

    google_places_api_key: str | None = None
    places_daily_limit: int | None = None

    brave_search_api_key: str | None = None
    brave_daily_limit: int | None = None

    osm_overpass_url: str | None = None
    osm_daily_limit: int | None = None

    google_sheets_client_email: str | None = None
    google_sheets_private_key: str | None = None
    google_sheets_spreadsheet_id: str | None = None
    google_sheets_service_account_json: str | None = None

    google_client_id: str | None = None
    google_client_secret: str | None = None

    meta_app_id: str | None = None
    meta_app_secret: str | None = None
    meta_access_token: str | None = None

    @classmethod
    def from_environ(cls, env: dict[str, str] | None = None) -> "EnvSettings":
        src = env if env is not None else dict(os.environ)

        def clean(name: str) -> str | None:
            val = src.get(name)
            return val.strip() if isinstance(val, str) and val.strip() else None

        node_env_raw = (clean("NODE_ENV") or "development").lower()
        if node_env_raw not in ("development", "production", "test"):
            node_env_raw = "development"

        return cls(
            node_env=node_env_raw,  # type: ignore[arg-type]
            api_port=_parse_int(clean("PORT") or clean("API_PORT"), 5000) or 5000,
            database_url=clean("DATABASE_URL")
            or "postgresql://postgres:postgres@localhost:5432/dokanmela?schema=public",
            test_database_url=clean("TEST_DATABASE_URL"),
            redis_url=clean("REDIS_URL") or "redis://localhost:6379",
            jwt_secret=clean("JWT_SECRET")
            or "default-jwt-secret-key-replace-in-production-min-32-chars",
            jwt_expires_in=clean("JWT_EXPIRES_IN") or "7d",
            allowed_origins=clean("ALLOWED_ORIGINS")
            or "http://localhost:3000,http://localhost:5000",
            frontend_url=clean("FRONTEND_URL"),
            seed_admin_email=clean("SEED_ADMIN_EMAIL") or "admin@dokanmela.local",
            seed_admin_password=clean("SEED_ADMIN_PASSWORD") or "change-me-in-production",
            use_mock_providers=_parse_bool(clean("USE_MOCK_PROVIDERS"), True),
            enable_browser_inspection=_parse_bool(clean("ENABLE_BROWSER_INSPECTION"), False),
            overture_enabled=_parse_bool(clean("OVERTURE_ENABLED"), False),
            overture_release=clean("OVERTURE_RELEASE") or "latest",
            ai_provider_order=clean("AI_PROVIDER_ORDER") or "gemini,grok",
            ai_provider_cooldown_seconds=_parse_int(
                clean("AI_PROVIDER_COOLDOWN_SECONDS"), 3600
            )
            or 3600,
            ai_call_delay_ms=_parse_int(clean("AI_CALL_DELAY_MS"), 1000) or 1000,
            gemini_api_key=clean("GEMINI_API_KEY"),
            gemini_model=clean("GEMINI_MODEL"),
            gemini_daily_limit=_parse_int(clean("GEMINI_DAILY_LIMIT")),
            xai_api_key=clean("XAI_API_KEY"),
            xai_model=clean("XAI_MODEL"),
            xai_base_url=clean("XAI_BASE_URL") or "https://api.x.ai/v1",
            grok_daily_limit=_parse_int(clean("GROK_DAILY_LIMIT")),
            openai_compat_name=clean("OPENAI_COMPAT_NAME"),
            openai_compat_base_url=clean("OPENAI_COMPAT_BASE_URL"),
            openai_compat_api_key=clean("OPENAI_COMPAT_API_KEY"),
            openai_compat_model=clean("OPENAI_COMPAT_MODEL"),
            openai_compat_daily_limit=_parse_int(clean("OPENAI_COMPAT_DAILY_LIMIT")),
            google_places_api_key=clean("GOOGLE_PLACES_API_KEY"),
            places_daily_limit=_parse_int(clean("PLACES_DAILY_LIMIT")),
            brave_search_api_key=clean("BRAVE_SEARCH_API_KEY"),
            brave_daily_limit=_parse_int(clean("BRAVE_DAILY_LIMIT")),
            osm_overpass_url=clean("OSM_OVERPASS_URL"),
            osm_daily_limit=_parse_int(clean("OSM_DAILY_LIMIT")),
            google_sheets_client_email=clean("GOOGLE_SHEETS_CLIENT_EMAIL"),
            google_sheets_private_key=clean("GOOGLE_SHEETS_PRIVATE_KEY"),
            google_sheets_spreadsheet_id=clean("GOOGLE_SHEETS_SPREADSHEET_ID"),
            google_sheets_service_account_json=clean("GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON"),
            google_client_id=clean("GOOGLE_CLIENT_ID"),
            google_client_secret=clean("GOOGLE_CLIENT_SECRET"),
            meta_app_id=clean("META_APP_ID"),
            meta_app_secret=clean("META_APP_SECRET"),
            meta_access_token=clean("META_ACCESS_TOKEN"),
        )


@lru_cache(maxsize=1)
def get_settings() -> EnvSettings:
    load_dotenv_file()
    return EnvSettings.from_environ()


# ---------------------------------------------------------------------------
# YAML Pipeline Config (ported from lead-generation/src/leadgen/config.py)
# ---------------------------------------------------------------------------

class ScopeConfig(BaseModel):
    city: str = "Dhaka"
    region_code: str = "BD"
    language: str = "en"
    max_pages_per_query: int = Field(default=3, ge=1, le=3)
    refresh_days: int = Field(default=30, ge=0)
    categories: list[str] = Field(default_factory=list)
    category_groups: dict[str, list[str]] = Field(default_factory=dict)
    areas: list[str] = Field(default_factory=lambda: ["Dhanmondi", "Mirpur 1", "Uttara"])

    @model_validator(mode="after")
    def _validate(self) -> "ScopeConfig":
        unknown = [t for t in self.category_groups if t not in THEMES]
        if unknown:
            raise ValueError(
                f"Unknown theme(s) in category_groups: {unknown}. Valid: {sorted(THEMES)}"
            )
        if not self.category_items():
            raise ValueError("Define at least one category (categories or category_groups).")
        return self

    def category_items(self) -> list[tuple[str | None, str]]:
        """(theme, category) pairs, de-duplicated by category text (first one wins)."""
        pairs: list[tuple[str | None, str]] = [(None, c) for c in self.categories]
        for theme, cats in self.category_groups.items():
            pairs.extend((theme, c) for c in cats)
        seen: set[str] = set()
        out: list[tuple[str | None, str]] = []
        for theme, cat in pairs:
            key = cat.strip().lower()
            if key and key not in seen:
                seen.add(key)
                out.append((theme, cat.strip()))
        return out


class BudgetConfig(BaseModel):
    max_requests_per_run: int = Field(default=100, ge=1)
    free_requests_per_month: int = Field(default=0, ge=0)
    monthly_budget_usd: float = Field(default=30.0, ge=0)
    est_cost_per_request_usd: float = Field(default=0.035, ge=0)


class OvertureConfig(BaseModel):
    """Free, open POI data from Overture Maps (no API key needed)."""

    release: str = "latest"
    bbox: tuple[float, float, float, float] = (90.20, 23.62, 90.55, 23.96)
    area_labels: list[str] = Field(default_factory=lambda: list(DHAKA_AREA_LABELS))


class PipelineConfig(BaseModel):
    scope: ScopeConfig = Field(default_factory=lambda: ScopeConfig(categories=["Clothing"]))
    budget: BudgetConfig = Field(default_factory=BudgetConfig)
    overture: OvertureConfig = Field(default_factory=OvertureConfig)


def load_pipeline_config(path: str | Path) -> PipelineConfig:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(
            f"Config file not found: {p}. Copy config.example.yaml to config.yaml first."
        )
    data = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    return PipelineConfig.model_validate(data)
