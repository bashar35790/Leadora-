# DokanMela Lead Finder (দোকানমেলা লিড ফাইন্ডার)

Internal B2B lead discovery, website verification, contact extraction, AI qualification, and Google Sheets / CSV export platform built for identifying Bangladeshi retail and SME merchants active on social platforms without a dedicated branded e-commerce website.

---

## System Architecture

```mermaid
flowchart TD
  Web["Next.js 15 Dashboard (apps/web)"] -->|"REST API + Cookie Auth"| Api["Express API Server (apps/api)"]
  Api -->|"Prisma ORM"| Postgres[("PostgreSQL 16 (packages/db)")]
  Api -->|"BullMQ Queues + Rate Limit + Cache"| Redis[("Redis 7")]
  Worker["BullMQ Worker Daemon (apps/worker)"] -->|"Consume Jobs"| Redis
  Worker -->|"Read/Write Leads, Runs, Scores"| Postgres
  Worker -->|"Core Engines (packages/core)"| Core["Discovery, Verification, AI, Scoring, Export"]
  Core -->|"ODbL Overpass"| OSM["OpenStreetMap Overpass"]
  Core -->|"Verify Mode"| Places["Google Places API (New)"]
  Core -->|"Transient Search"| Brave["Brave Search API"]
  Core -->|"Fallback Chain"| AI["Gemini -> xAI Grok -> OpenAI-Compatible"]
  Core -->|"Service Account v4"| Sheets["Google Sheets API"]
```

For detailed package boundaries, queue lifecycles, caching keys, and data models, see [Architecture & Operations Guide](docs/architecture.md).

---

## Monorepo Layout

| Workspace         | Package             | Purpose                                                                                                                                                                                                                                        |
| ----------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`        | `@dokanmela/web`    | Next.js 15 App Router dashboard, auth flows (credentials + Google OAuth), discovery launcher, leads table, bulk export UI, and settings                                                                                                        |
| `apps/api`        | `@dokanmela/api`    | Express REST API (`/api/v1`), HS256 JWT cookie + CSRF protection, Redis rate limiting, audit logger, streaming CSV & queued Sheets export                                                                                                      |
| `apps/worker`     | `@dokanmela/worker` | BullMQ daemon processing `discovery-queue`, `verification-queue`, `qualification-queue`, `export-queue`, and optional `browser-inspect-queue`                                                                                                  |
| `packages/core`   | `@dokanmela/core`   | Domain services: `DiscoveryOrchestrator`, `DedupService`, `WebsiteCheckerService`, `ContactExtractorService`, `AiLeadQualificationService`, `AiProviderChain`, `ScoringService`, `CacheService`, `SheetsExportService`, `ExportHistoryService` |
| `packages/db`     | `@dokanmela/db`     | Prisma 6 schema (15 models), generated client, and production-guarded seed script                                                                                                                                                              |
| `packages/shared` | `@dokanmela/shared` | Shared Zod validation schemas, enums, DTOs, BD phone normalizer, Unicode NFC Bangla string normalizer                                                                                                                                          |
| `packages/config` | `@dokanmela/config` | Shared ESLint/TypeScript/Prettier workspace configs                                                                                                                                                                                            |

---

## Quickstart (Local Development)

### Option A — Everything in Docker (recommended for local development)

Run PostgreSQL, Redis, database setup (schema push + seed), the API, the worker, and the Next.js web app inside Docker. No host PostgreSQL/Redis, Neon, or Upstash connection is needed for local development.

**Prerequisites:** Docker Desktop (or Docker Engine + Compose v2).

1. Review `.env` (copy from `.env.example` if missing) and set `JWT_SECRET`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and any provider keys. Keep `USE_MOCK_PROVIDERS=true` for offline development.
2. Build and start the full stack:

   ```bash
   docker compose up -d --build
   ```

   Compose automatically overrides `DATABASE_URL` and `REDIS_URL` to point at the in-network `postgres` and `redis` containers, and the one-shot `db-setup` service pushes the Prisma schema and seeds the database.

3. Open the app:
   - Web UI: `http://localhost:3000`
   - Express API: `http://localhost:5000` (`GET /health`, `GET /api/v1`)
   - PostgreSQL: `localhost:5432`
   - Redis: `localhost:6379`

Useful commands:

```bash
docker compose logs -f              # follow all logs
docker compose logs -f api worker   # follow selected services
docker compose ps                   # check service status/health
docker compose down                 # stop the stack (keeps data volumes)
docker compose down -v              # stop and reset Postgres/Redis data
docker compose up -d --build        # rebuild after dependency or package changes
```

Source folders for `api`, `worker`, and `web` are bind-mounted from the host, so code edits trigger hot reload automatically. After changing dependencies, the Prisma schema, or workspace packages (`packages/*`), rebuild with `docker compose up -d --build`.

### Option B — Host Apps with Containerized PostgreSQL & Redis

#### Prerequisites

- **Node.js** `>= 22.0.0` (see [.nvmrc](.nvmrc))
- **pnpm** `10.34.6` (`corepack enable`)
- **PostgreSQL 16** and **Redis 7** (via Docker Compose or managed Neon / Upstash instances)

#### 1. Install Dependencies & Configure Environment

```bash
pnpm install
cp .env.example .env
```

Review [.env.example](.env.example) and set `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` (at least 32 chars), and any provider API keys in `.env`. Keep `USE_MOCK_PROVIDERS=true` for offline/sandbox development without billing external APIs.

#### 2. Start PostgreSQL & Redis (Optional Local Containers)

```bash
docker compose up -d postgres redis
```

#### 3. Push Database Schema & Seed Initial Data

```bash
pnpm --filter @dokanmela/db build
pnpm --filter @dokanmela/db db:push
pnpm --filter @dokanmela/db db:seed
```

> **Production Seed Guard:** In `NODE_ENV=production`, `packages/db/prisma/seed.ts` aborts immediately if `SEED_ADMIN_PASSWORD` is still `change-me-in-production`.

#### 4. Start All Applications

```bash
pnpm dev
```

- Web UI: `http://localhost:3000`
- Express API: `http://localhost:5000` (`GET /health`, `GET /api/v1`)
- Worker daemon: consumes BullMQ queues from `REDIS_URL`

---

## Partial Discovery Resumability & Qualification Retries

- **Daily Provider Quotas & Partial Jobs:** `ProviderQuota` tracks daily caps (`PLACES_DAILY_LIMIT`, `BRAVE_DAILY_LIMIT`, `OSM_DAILY_LIMIT`) in Redis with `AppSetting` fallback. When a discovery provider hits its daily cap, `DiscoveryOrchestrator` records the skip, completes remaining providers, and marks `SearchJob.status = PARTIAL`. Operators can resume `PARTIAL` or `FAILED` jobs later via `POST /api/v1/discovery/jobs/:id/retry` without duplicating existing leads (`DedupService` keeps re-ingestion idempotent).
- **Qualification Pre-Filter & Retry Backoff:** `QualificationPreFilterService` checks public evidence sufficiency before calling an LLM. Leads rejected by the deterministic pre-filter are marked `QualificationStatus.FAILED` without retrying. When live AI providers fail with transient/quota errors (`429`, `5xx`, timeouts), `AiProviderChain` applies per-provider cooldown (`AI_PROVIDER_COOLDOWN_SECONDS`) and falls through the ordered chain (`AI_PROVIDER_ORDER`); if every configured provider fails, `Lead.qualificationStatus` remains `PENDING` and BullMQ retries the job with exponential backoff (`AI_CALL_DELAY_MS` paces outbound calls). Unchanged public evidence (`evidenceHash` SHA-256 match) skips redundant AI calls unless `force: true` is passed.

---

## Third-Party Terms, Attribution & Privacy Compliance

1. **OpenStreetMap (ODbL):**
   Map/POI data sourced from OpenStreetMap Overpass carries the required attribution **"© OpenStreetMap contributors"** in both this documentation and the dashboard UI footer ([footer.tsx](apps/web/src/components/layout/footer.tsx)). `OsmOverpassProvider` restricts queries to small named areas, executes sequentially with pacing, enforces timeouts, and respects `OSM_DAILY_LIMIT`.
2. **Google Maps Platform / Google Places API (New):**
   - `GOOGLE_PLACES_API_KEY` may use a **Google Maps Demo Key for prototype evaluation only**, subject to Google's demo-key terms and per-API daily caps (`PLACES_DAILY_LIMIT` is configured via env and never hardcoded).
   - **Production requires a standard Google Maps Platform API key and an explicit terms review** prior to launch.
   - Places runs strictly in **verify mode** (`places.id`, `places.websiteUri` lookup for businesses already discovered from other sources). Only `LeadSource.externalId` (Place ID) is retained permanently; auxiliary Places fields are treated as short-lived cache entries governed by `LeadSource.refreshAfter` TTL.
3. **Brave Search API (Transient Use Only):**
   Brave Search responses are processed strictly in-memory for URL candidate discovery and are **never cached in Redis or persisted raw in PostgreSQL**. See the full engineering policy in [docs/compliance/search-storage-policy.md](docs/compliance/search-storage-policy.md).
4. **AI Provider Privacy Guarantee (Gemini, xAI Grok, OpenAI-Compatible):**
   - AI prompts include **only public business evidence** (business name, category, location, public excerpts, and public source URLs). User accounts, authentication data, internal notes, and `ActivityLog` records are never sent.
   - No provider data-sharing, fine-tuning, or training feedback program is enabled.
   - Every qualification stores `providerName` and `modelName` on `AiQualification` for auditability.
5. **Responsible Outreach Notice:**
   This workspace is an internal B2B sales research console for manual qualification and outreach preparation; automated bulk unsolicited messaging is prohibited.

---

## Environment Variables Reference

All configuration keys are documented in [.env.example](.env.example). Model IDs, API keys, base URLs, and daily caps are read from environment variables and never hardcoded in provider clients.

| Variable                                                                                          | Description                                                                                                       |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                        | `development`, `production`, or `test` (controls cookie `secure` flag and seed guard)                             |
| `API_PORT` / `PORT`                                                                               | Express API listening port (default `5000`)                                                                       |
| `NEXT_PUBLIC_API_URL`                                                                             | Browser-facing API origin (`http://localhost:5000`)                                                               |
| `INTERNAL_API_URL`                                                                                | Internal API origin used by Next.js server rewrites (e.g. `http://api:5000` in Docker)                            |
| `DATABASE_URL`                                                                                    | PostgreSQL 16 connection string                                                                                   |
| `TEST_DATABASE_URL`                                                                               | Isolated test database connection string (must contain `test` unless `ALLOW_NON_TEST_DATABASE=true`)              |
| `REDIS_URL`                                                                                       | Redis 7 TCP/TLS connection string used by BullMQ, `CacheService`, `ProviderQuota`, and rate limiter               |
| `JWT_SECRET`                                                                                      | HS256 signing secret shared between `apps/api` and `apps/web` middleware (min 16 chars; 32+ recommended)          |
| `JWT_EXPIRES_IN`                                                                                  | Session token lifetime (default `7d`)                                                                             |
| `ALLOWED_ORIGINS`                                                                                 | Comma-separated CORS/CSRF allowed origins                                                                         |
| `FRONTEND_URL`                                                                                    | Canonical web origin used for OAuth redirects                                                                     |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`                                                        | Initial admin credentials for `db:seed`                                                                           |
| `USE_MOCK_PROVIDERS`                                                                              | `true` routes discovery, web search, AI qualification, and Sheets through deterministic mocks                     |
| `ENABLE_BROWSER_INSPECTION`                                                                       | `true` enables optional Playwright inspection worker on `browser-inspect-queue`                                   |
| `AI_PROVIDER_ORDER`                                                                               | Comma-separated AI fallback order, e.g. `gemini,grok,openai` or `gemini,grok,openai_compat`                       |
| `AI_PROVIDER_COOLDOWN_SECONDS`                                                                    | Per-provider cooldown window after a quota/429 error (default `3600`)                                             |
| `AI_CALL_DELAY_MS`                                                                                | Minimum pacing delay between outbound AI calls in milliseconds (default `1000`)                                   |
| `GEMINI_API_KEY` / `GEMINI_MODEL` / `GEMINI_DAILY_LIMIT`                                          | Google Gemini credentials, model ID, and optional daily cap                                                       |
| `XAI_API_KEY` / `XAI_MODEL` / `XAI_BASE_URL` / `GROK_DAILY_LIMIT`                                 | xAI Grok API key, model, OpenAI-compatible base URL (`https://api.x.ai/v1`), and optional daily cap               |
| `OPENAI_COMPAT_NAME` / `OPENAI_COMPAT_BASE_URL` / `OPENAI_COMPAT_API_KEY` / `OPENAI_COMPAT_MODEL` | Generic OpenAI-compatible provider config (e.g. OpenAI `https://api.openai.com/v1`)                               |
| `GOOGLE_PLACES_API_KEY` / `PLACES_DAILY_LIMIT`                                                    | Google Places (New) key and operator-configured daily cap                                                         |
| `BRAVE_SEARCH_API_KEY` / `BRAVE_DAILY_LIMIT`                                                      | Brave Search key and daily cap                                                                                    |
| `OSM_OVERPASS_URL` / `OSM_DAILY_LIMIT`                                                            | Optional Overpass endpoint override and daily request cap                                                         |
| `GOOGLE_SHEETS_CLIENT_EMAIL` / `GOOGLE_SHEETS_PRIVATE_KEY` / `GOOGLE_SHEETS_SPREADSHEET_ID`       | Google Sheets Service Account v4 credentials and default spreadsheet ID (or `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`                                                       | Google OAuth 2.0 credentials for team sign-in                                                                     |

---

## Production Deployment (Docker)

Production multi-stage Dockerfiles are provided for all three runtime services:

- [apps/api/Dockerfile](apps/api/Dockerfile)
- [apps/web/Dockerfile](apps/web/Dockerfile)
- [apps/worker/Dockerfile](apps/worker/Dockerfile) (lightweight by default; pass `--build-arg INSTALL_PLAYWRIGHT=true` when headless browser inspection is needed)
- [docker-compose.prod.yml](docker-compose.prod.yml)

```bash
# Build and start full production stack (PostgreSQL, Redis, API, Worker, Web)
docker compose -f docker-compose.prod.yml up -d --build

# Run schema push on the production database container
docker compose -f docker-compose.prod.yml exec api pnpm --filter @dokanmela/db db:deploy
```

---

## Quality Verification Gates

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```
