# DokanMela Lead Finder — Updated Architecture & Python Backend Implementation Plan

> **System Name**: DokanMela Lead Finder  
> **Codebase Target Directory**: `D:\AI Projects\fullstack\AI Lead Generation Platform\`  
> **Architecture Style**: Polyglot Monorepo — Next.js 15 App Router Frontend (`apps/web`) + **Python 3.11+ Backend** (`packages/leadgen`, `apps/api` FastAPI, `apps/worker` Async Redis Worker) following the `lead-generation` pipeline architecture, backed by PostgreSQL 16 and Redis 7.

---

## 1. Executive Summary & Review of Both Codebases

### 1.1 Review of `lead-generation` (Python Reference Pipeline)
The `lead-generation` project (`dokan-leads`) establishes a clean, modular, idempotent Python 3.11+ pipeline with:
- **Stack**: `pydantic` v2, `httpx`, `typer`, `phonenumbers`, `pyyaml`, `duckdb`, `pytest`.
- **Module layout** (`src/leadgen/`):
  - `config.py`: Pydantic-validated `ScopeConfig`, `BudgetConfig`, `OvertureConfig`, and YAML/env configuration loading.
  - `models.py`: Common `Lead` Pydantic contract returned by all discovery adapters.
  - `phone.py`: `phonenumbers`-based BD E.164 normalization (`normalize_phone`) and `wa.me` WhatsApp deep-link generation (`wa_link`).
  - `themes.py`: Official Dokan Mela storefront themes (`THEMES`) and demo URL builder (`demo_url`).
  - `budget.py`: `BudgetGuard` enforcing per-run caps, free monthly allowances, and monthly spend ceilings.
  - `adapters/`:
    - `overture.py`: Free, zero-API-key **Overture Maps** POI discovery reading public S3 Parquet via `duckdb`, with category token matching, URL classification, neighborhood labeling (`DHAKA_AREA_LABELS`), and Google Maps URL generation.
    - `places.py`: **Google Places API (New)** client with strict `X-Goog-FieldMask`, exponential retry/backoff on 429/5xx, and `BudgetGuard` integration.
  - `stages/`: `discover.py` and `discover_overture.py` implementing idempotent filtering, suppression/dedup checks, query logging, and run tracking.
  - `cli.py`: `typer` CLI (`init-db`, `discover`, `discover-overture`, `stats`, `export`).

### 1.2 Review of `AI Lead Generation Platform` (`plan.md` & `execution-plan.md`)
The `AI Lead Generation Platform` delivers the full SaaS platform around that pipeline:
- **Frontend (`apps/web`)**: Next.js 15 App Router dashboard (Auth login/register/Google OAuth, Analytics Overview, Discovery Launcher with live progress polling, Leads Data Table with filters/bulk actions, Lead Detail with score breakdown/AI pitch/notes/activity, Search Jobs history & retry, Admin User Management, Settings & API Health, OSM attribution footer).
- **Shared Frontend Contracts (`packages/shared`)**: TypeScript enums, Zod schemas, and DTOs consumed by `apps/web`.
- **Database (`PostgreSQL 16`)**: 15 relational models (`User`, `SearchJob`, `JobRun`, `SearchJobLead`, `Lead`, `LeadContact`, `LeadSource`, `LeadScore`, `AiQualification`, `LeadNote`, `ActivityLog`, `ExportHistory`, `ExportLeadItem`, `SearchKeyword`, `AppSetting`).
- **Previously TypeScript Backend (`apps/api`, `apps/worker`, `packages/core`, `packages/db`)**: Express REST API, BullMQ worker, Prisma ORM, and TS domain services.

### 1.3 Why & How We Convert the Backend to Python (Following `lead-generation`)
Converting the backend to Python unifies all discovery, scraping/probing, phone normalization, DuckDB/Overture Maps ingestion, AI qualification, and data export logic into the same clean Python stack used by `lead-generation`, while keeping **100% API, cookie, JWT (`HS256`), and PostgreSQL schema compatibility** with the Next.js 15 frontend (`apps/web`):
1. **Shared Python Core (`packages/leadgen`)**: Mirrors `lead-generation`'s clean `src/leadgen/` layout (`config.py`, `models.py`, `db.py`, `phone.py`, `themes.py`, `budget.py`, `cache.py`, `cli.py`, `adapters/`, `stages/`) and upgrades storage from SQLite to **PostgreSQL 16 (SQLAlchemy 2.0)** + **Redis 7** while preserving `lead-generation`'s Overture Maps (`duckdb`), `phonenumbers`, `themes.py`, and `BudgetGuard` patterns.
2. **FastAPI REST Backend (`apps/api`)**: Replaces Express with **FastAPI + Uvicorn** on port `5000`, serving the exact `/api/v1/*` routes, `{ "success": true, "data": ... }` response envelopes, `dokanmela_token` HS256 `httpOnly` cookie, CSRF Origin/Content-Type protection, Redis IP rate limiting, streaming CSV export, and async Redis queue dispatch.
3. **Async Python Worker (`apps/worker`)**: Replaces BullMQ with an **asyncio + `redis.asyncio`** worker daemon consuming `discovery-queue`, `verification-queue`, `qualification-queue`, `export-queue`, and optional `browser-inspect-queue` with deterministic job IDs, exponential backoff retries, and graceful `SIGINT`/`SIGTERM` shutdown (compatible with both Linux/Docker and Windows).

---

## 2. Updated Monorepo & Directory Structure

```
.
├── .env.example                   # Shared env vars (API_PORT=5000, DATABASE_URL, REDIS_URL, JWT_SECRET, etc.)
├── .gitignore
├── config.example.yaml            # Optional YAML scope/theme/budget config (ported from lead-generation)
├── docker-compose.yml             # Postgres 16, Redis 7, db-setup (Python), api (FastAPI), worker (Python), web (Next.js)
├── docker-compose.prod.yml        # Production multi-stage compose
├── package.json                   # Root JS workspace (web + shared + config)
├── pnpm-workspace.yaml            # apps/web, packages/shared, packages/config
├── turbo.json
├── plan.md                        # Original TS plan (historical reference)
├── execution-plan.md              # Original TS execution plan (historical reference)
├── updated-plan.md                # This updated Python-backend architectural & execution plan
│
├── apps/
│   ├── web/                       # Next.js 15 App Router Frontend (TypeScript, unchanged API contract)
│   │
│   ├── api/                       # Python FastAPI REST API (v1)
│   │   ├── Dockerfile             # python:3.12-slim + uvicorn
│   │   ├── pyproject.toml
│   │   ├── src/dokan_api/
│   │   │   ├── main.py            # FastAPI app, CORS, CSRF, security headers, error handlers
│   │   │   ├── deps.py            # DB session, auth dependencies, RBAC (ADMIN / MEMBER)
│   │   │   ├── security.py        # HS256 JWT (PyJWT), bcrypt, Redis login rate limiter
│   │   │   ├── audit.py           # ActivityLog persistence helper
│   │   │   ├── queue_client.py    # Deterministic Redis queue producer
│   │   │   └── routes/            # auth, google_auth, users, discovery, leads, exports, analytics, settings
│   │   └── tests/                 # pytest + FastAPI TestClient integration tests
│   │
│   └── worker/                    # Python Async Redis Background Worker
│       ├── Dockerfile             # python:3.12-slim (optional Playwright when ENABLE_BROWSER_INSPECTION=true)
│       ├── pyproject.toml
│       ├── src/dokan_worker/
│       │   ├── main.py            # Async queue consumer loop + retry/backoff + graceful shutdown
│       │   └── processors/        # discovery.py, verification.py, qualification.py, export.py, browser_inspect.py
│       └── tests/
│
├── packages/
│   ├── leadgen/                   # Shared Python Core & Domain Engine (following lead-generation)
│   │   ├── pyproject.toml
│   │   ├── src/leadgen/
│   │   │   ├── __init__.py
│   │   │   ├── config.py          # EnvSettings + YAML ScopeConfig, BudgetConfig, OvertureConfig
│   │   │   ├── models.py          # Pydantic v2 domain models, enums, qualification & API schemas
│   │   │   ├── db.py              # SQLAlchemy 2.0 ORM (15 PostgreSQL models) + init_db + seed_db
│   │   │   ├── phone.py           # phonenumbers +880 E.164 normalization (with Bengali digits) + wa_link
│   │   │   ├── text_utils.py      # Unicode NFC Bangla normalizer, Levenshtein similarity, Haversine distance
│   │   │   ├── themes.py          # Dokan Mela storefront themes & demo URLs
│   │   │   ├── budget.py          # BudgetGuard + ProviderQuota (Redis daily counters + AppSetting fallback + cooldowns)
│   │   │   ├── cache.py           # Fail-open Redis CacheService (website check 24h, analytics 60s)
│   │   │   ├── cli.py             # Typer CLI: init-db, seed, discover-overture, stats, export
│   │   │   ├── adapters/
│   │   │   │   ├── overture.py    # Overture Maps S3 Parquet via DuckDB (free POI discovery)
│   │   │   │   ├── osm.py         # OpenStreetMap Overpass area-scoped discovery (ODbL)
│   │   │   │   ├── places.py      # Google Places API (New) verify-mode & search client + TTL cache metadata
│   │   │   │   ├── brave.py       # Brave Search transient query builder & parser
│   │   │   │   ├── meta.py        # Optional Meta Graph API adapter
│   │   │   │   ├── mock_discovery.py # Deterministic BD mock dataset (OSM/Places/Overture shapes)
│   │   │   │   ├── sheets.py      # Google Sheets v4 Service Account adapter + mock mode
│   │   │   │   └── ai/            # base.py, gemini.py, grok.py, openai_compat.py, mock_ai.py, chain.py
│   │   │   └── stages/
│   │   │       ├── dedup.py       # Ordered cascade: Place ID > OSM ID > Overture > FB > Domain > Phone > Fuzzy+150m
│   │   │       ├── ssrf_guard.py  # DNS resolution + RFC1918/loopback/metadata IP blocking
│   │   │       ├── safe_http.py   # httpx safe probe (5s timeout, max 3 SSRF-checked redirects, 2MB cap)
│   │   │       ├── domain_classifier.py # Social/marketplace vs independent domain classification
│   │   │       ├── website_checker.py   # NO_WEBSITE_FOUND / UNKNOWN / HAS_WEBSITE + parked + identity match
│   │   │       ├── contacts.py    # Public phone/email/WhatsApp extraction & mandatory sourceUrl attribution
│   │   │       ├── qualify.py     # Deterministic pre-filter, privacy-safe payload, SHA-256 hash, AI chain, anti-hallucination
│   │   │       ├── score.py       # Deterministic 0-100 scoring matrix
│   │   │       ├── discover.py    # DiscoveryOrchestrator + DiscoveryIngestionService (incl. PARTIAL handling)
│   │   │       └── export.py      # 14-column CSV (formula-safe) + tracked Google Sheets export
│   │   └── tests/                 # pytest unit tests for every adapter & stage
│   │
│   ├── shared/                    # TypeScript Zod schemas, enums & DTOs for apps/web
│   └── config/                    # Shared ESLint/Prettier config for JS workspace
│
└── docs/
    └── compliance/                # Third-party API terms, storage policies, attribution
```

---

## 3. Technology Stack Mapping (TypeScript -> Python Backend)

| Layer / Module | Previous (TypeScript) | Updated (Python following `lead-generation`) | Notes & Compatibility |
|---|---|---|---|
| **Frontend** | Next.js 15 (`apps/web`) | Next.js 15 (`apps/web`) | Kept unchanged; proxies `/api/*` to port `5000`. |
| **Shared Frontend Types** | `packages/shared` | `packages/shared` | Kept for `@dokanmela/web` compile/type safety. |
| **REST API** | Express + Zod (`apps/api`) | **FastAPI + Pydantic v2 + Uvicorn** (`apps/api`) | Exact same `/api/v1/*` routes, status codes, JSON envelopes, `dokanmela_token` HS256 cookie. |
| **Validation & Models** | Zod | **Pydantic v2** (`leadgen/models.py`, `leadgen/config.py`) | Strict runtime validation & structured AI output validation. |
| **ORM & Migrations** | Prisma (`packages/db`) | **SQLAlchemy 2.0 + `psycopg` v3** (`leadgen/db.py`) | Exact 15 PostgreSQL tables/enums/constraints; `leadgen init-db` & `leadgen seed` CLI commands. |
| **Background Queue** | BullMQ + `ioredis` | **Async Python Redis Queue** (`dokan_worker` + `redis.asyncio`) | Deterministic job IDs, retries with exponential backoff, Windows & Linux compatible. |
| **HTTP Client** | `fetch` / `undici` | **`httpx`** (`adapters/` & `stages/safe_http.py`) | Async & sync HTTP with custom SSRF-checked redirect validation, timeouts, and retries. |
| **Phone Normalization** | Custom regex | **`phonenumbers` + Bengali numeral conversion** (`leadgen/phone.py`) | Ported from `lead-generation` + supports `০-৯` numerals and `+8801XXXXXXXXX` E.164. |
| **Open Data Discovery** | OSM Overpass only | **Overture Maps (DuckDB S3 Parquet) + OSM Overpass** | Adds `lead-generation`'s free zero-key Overture Maps discovery + Dokan Mela `themes.py` demo URLs. |
| **AI Fallback Chain** | `@google/genai` + `fetch` | **`httpx` unified adapters** (`GeminiAdapter`, `GrokAdapter`, `OpenAiCompatibleAdapter`, `MockAiAdapter`) | Env-only model names, 429 cooldowns, call pacing, shared Pydantic validation. |
| **Google Auth & Sheets** | `googleapis` / `google-auth-library` | **`google-auth` / `httpx` REST** (`adapters/sheets.py`, `google_auth.py`) | Service Account JWT assertion for Sheets v4 + OAuth 2.0 flow + mock mode. |
| **CLI Tooling** | npm/tsx scripts | **Typer CLI** (`leadgen`) | `leadgen init-db`, `leadgen seed`, `leadgen discover-overture`, `leadgen stats`, `leadgen export`. |
| **Backend Testing** | Vitest + Supertest | **pytest + FastAPI TestClient** | Comprehensive unit & integration test suites across `packages/leadgen`, `apps/api`, `apps/worker`. |

---

## 4. Database Schema Compatibility (15 PostgreSQL Models)

`packages/leadgen/src/leadgen/db.py` maps SQLAlchemy 2.0 models directly to the 15 PostgreSQL tables and 9 enum types defined in the original architecture (`"User"`, `"SearchJob"`, `"JobRun"`, `"SearchJobLead"`, `"Lead"`, `"LeadContact"`, `"LeadSource"`, `"LeadScore"`, `"AiQualification"`, `"LeadNote"`, `"ActivityLog"`, `"ExportHistory"`, `"ExportLeadItem"`, `"SearchKeyword"`, `"AppSetting"`), preserving every column name, nullable unique constraint (`(createdById, osmId)`, `(createdById, facebookUrl)`, `(createdById, normalizedDomain)`, `(createdById, normalizedPhone)`), and index.

- **Optional Lead Theme Enrichment**: `LeadSource.metadata` / `SearchJob.keywords` / CSV export also support Dokan Mela `theme` and `demo_url` resolution via `leadgen.themes` (`THEMES`, `demo_url`), mirroring `lead-generation` without breaking the 15-table schema contract.

---

## 5. Discovery, Verification, Qualification & Export Pipelines

### 5.1 Discovery Orchestrator (`leadgen/stages/discover.py`)
1. Checks `ProviderQuota` (Redis daily counters + `AppSetting` fallback) and `BudgetGuard` before calling external APIs.
2. Runs configured discovery adapters in order:
   - `MockDiscoveryAdapter` (when `USE_MOCK_PROVIDERS=true`)
   - `OvertureAdapter` (when `OVERTURE_ENABLED=true`, querying Overture Maps S3 Parquet via `duckdb` for the configured city/area bbox — free, zero API key!)
   - `OsmOverpassAdapter` (small named areas only, serial rate-limited requests, `© OpenStreetMap contributors` attribution)
   - `BraveSearchAdapter` (transient in-memory search for Facebook pages & candidate websites; never cached raw)
3. Passes all candidates through `DedupService` (`GOOGLE_PLACE_ID > OSM_ID > FACEBOOK_URL > DOMAIN > PHONE > FUZZY_NAME_CITY` with Haversine distance <= 150 m).
4. Optionally verifies non-Google leads via `GooglePlacesVerifyProvider` (`places.id`, `places.websiteUri` only; `refreshAfter` TTL tracking).
5. Marks `SearchJob` as `PARTIAL` if any provider hits daily quota so it can be resumed next day via `POST /api/v1/discovery/jobs/{id}/retry`.

### 5.2 Website Verification & SSRF Shield (`leadgen/stages/website_checker.py`)
- `SsrfGuard` resolves hostnames via `socket.getaddrinfo` and blocks loopback, RFC 1918 private ranges, link-local, carrier-grade NAT, and cloud metadata (`169.254.169.254`).
- `SafeHttpService` uses `httpx` with manual redirect handling (max 3 redirects, each validated against `SsrfGuard`), 5 s timeout, 2 MB body cap, and strict `http`/`https` protocol check.
- `DomainClassifier` marks social/marketplace links (`facebook.com`, `instagram.com`, `daraz`, `bikroy`, `linktr.ee`, `wa.me`, etc.) as `NO_WEBSITE_FOUND`.
- Parked domains (`PARKED_DOMAIN_KEYWORDS`) and `NXDOMAIN` classify as `NO_WEBSITE_FOUND`; timeouts/5xx/identity mismatch classify as `UNKNOWN`; verified branded HTML sites classify as `HAS_WEBSITE`.
- Results are cached fail-open in Redis (`website-check:{domain}`, TTL 24 h, bypassed via `?refresh=true`).

### 5.3 AI Qualification & Deterministic Scoring (`leadgen/stages/qualify.py`, `score.py`)
- **Pre-filter**: Requires Facebook URL, `websiteStatus != HAS_WEBSITE`, and at least one public phone; rejections mark `qualificationStatus = FAILED` without calling an LLM.
- **Privacy**: Sends only public business evidence (name, category, location, public snippets, source URLs).
- **Evidence Hash**: SHA-256 of canonical public evidence skips redundant LLM calls unless `force=true`.
- **Fallback Chain (`AiProviderChain`)**: Executes `AI_PROVIDER_ORDER` (`gemini`, `grok`, `openai_compat`, or `mock` when `USE_MOCK_PROVIDERS=true`), applies `AI_CALL_DELAY_MS` pacing and `AI_PROVIDER_COOLDOWN_SECONDS` cooldowns on 429/quota, stops on 4xx bad-request bugs, and validates output with Pydantic `QualificationJson` + zero contact-hallucination guardrails.
- **Deterministic Score (0–100)**: Active Facebook (20) + No Website (30, or 10 for `UNKNOWN`) + Public Phone (15) + Public Email (15) + Product Showcase with non-empty snippet (10) + Online Ordering with non-empty snippet (10).

### 5.4 Exports (`leadgen/stages/export.py` & `adapters/sheets.py`)
- **CSV Streaming**: Exact 14-column header contract matching Google Sheets, RFC 4180 quoting, and spreadsheet formula-injection neutralization (`'=` / `'+'` / `'-'` / `'@'` prefixing).
- **Google Sheets**: Asynchronous export via `apps/worker`, verifying headers `A1:N1`, skipping previously exported leads (`ExportLeadItem`), and recording `ExportHistory` + `ActivityLog`.

---

## 6. Phased Execution Plan (Python Backend Implementation)

1. **Phase 1 — Core Python Package (`packages/leadgen`)**:
   - Scaffold `pyproject.toml`, `config.py`, `models.py`, `phone.py`, `text_utils.py`, `themes.py`, `db.py` (15 SQLAlchemy models + `init_db` + production-guarded `seed_db`), `budget.py`, `cache.py`, and `cli.py`.
2. **Phase 2 — Discovery, Verification, AI, Scoring & Export (`packages/leadgen`)**:
   - Implement `adapters/` (`overture.py`, `osm.py`, `places.py`, `brave.py`, `meta.py`, `mock_discovery.py`, `sheets.py`, `ai/*`) and `stages/` (`dedup.py`, `ssrf_guard.py`, `safe_http.py`, `domain_classifier.py`, `website_checker.py`, `contacts.py`, `qualify.py`, `score.py`, `discover.py`, `export.py`).
3. **Phase 3 — FastAPI REST Server (`apps/api`)**:
   - Implement `dokan_api` with FastAPI, HS256 JWT `dokanmela_token` cookie, CSRF Origin/JSON middleware, security headers, Redis login rate limiter, audit logger, and all `/api/v1/*` routes (`auth`, `google_auth`, `users`, `discovery`, `leads`, `exports`, `analytics`, `settings`).
4. **Phase 4 — Async Python Background Worker (`apps/worker`)**:
   - Implement `dokan_worker` Redis async queue consumer and processors (`discovery`, `verification`, `qualification`, `export`, optional `browser_inspect`) with deterministic job IDs, exponential backoff retries, and clean shutdown.
5. **Phase 5 — Docker, Workspace & End-to-End Verification**:
   - Update `docker-compose.yml`, `docker-compose.prod.yml`, `apps/api/Dockerfile`, `apps/worker/Dockerfile`, `package.json`, `pnpm-workspace.yaml`, `.gitignore`, `.env.example`, and `README.md`.
   - Run `pytest` across `packages/leadgen`, `apps/api`, and `apps/worker`, plus verify `apps/web` typecheck/compatibility.
