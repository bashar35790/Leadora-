# DokanMela Lead Finder — Architecture & Operations Guide

## 1. Service & Package Boundaries

```mermaid
flowchart LR
  subgraph Clients
    Browser["Web Browser"]
  end

  subgraph WebApp["apps/web (Next.js 15)"]
    Middleware["Edge Middleware (HS256 jose)"]
    Pages["App Router UI + TanStack Query"]
    Proxy["/api/* Rewrite Proxy"]
  end

  subgraph ApiApp["apps/api (Express)"]
    Security["Helmet + CSP + CORS + CSRF Origin Check"]
    RateLimit["RedisStore Login Rate Limiter"]
    Audit["Audit Logger -> ActivityLog"]
    Routes["REST Controllers (/api/v1)"]
  end

  subgraph WorkerApp["apps/worker (BullMQ)"]
    DiscoveryW["discovery-queue Worker"]
    VerifyW["verification-queue Worker"]
    QualifyW["qualification-queue Worker"]
    ExportW["export-queue Worker"]
    BrowserW["browser-inspect-queue (Optional Playwright)"]
  end

  subgraph CorePkg["packages/core"]
    Orchestrator["DiscoveryOrchestrator + DedupService"]
    Probe["WebsiteCheckerService + SsrfGuard"]
    Extract["ContactExtractor + Verification"]
    AIChain["AiLeadQualificationService + AiProviderChain"]
    Score["ScoringService (0-100)"]
    Cache["Fail-Open CacheService"]
    Sheets["SheetsExportService + ExportHistoryService"]
  end

  subgraph DataLayer["State"]
    PG[("PostgreSQL 16 (packages/db)")]
    RD[("Redis 7")]
  end

  Browser --> Middleware --> Pages --> Proxy --> Security --> Routes
  Routes --> RateLimit
  Routes --> Audit
  Routes --> CorePkg
  Routes --> PG
  Routes --> RD
  WorkerApp --> RD
  WorkerApp --> CorePkg
  CorePkg --> PG
  CorePkg --> RD
```

### Package Boundary Rules

1. `packages/shared`: Pure TypeScript types, enums, Zod schemas, BD E.164 phone normalization (`normalizeBdPhone`), and Unicode NFC Bangla normalization (`normalizeBusinessName`). Never imports Prisma, Express, or Node-only secrets.
2. `packages/db`: Owns `prisma/schema.prisma` (15 models), migrations, client singleton (`prisma`), and production-guarded `seed.ts`.
3. `packages/core`: Pure domain logic and third-party provider integrations (`OsmOverpassProvider`, `GooglePlacesProvider`, `BraveSearchProvider`, `WebsiteCheckerService`, `AiProviderChain`, `ScoringService`, `CacheService`, `SheetsExportService`, `ExportHistoryService`).
4. `apps/api`: Thin HTTP transport, auth/RBAC, CSRF, Redis rate limiting, security audit logging, streaming CSV, and BullMQ enqueue endpoints.
5. `apps/worker`: Background queue consumers with deterministic job IDs (`discover:${searchJobId}`, `verify:${leadId}:${minute}`, `qualify:${leadId}`, `export:${exportHistoryId}`) and graceful `SIGINT`/`SIGTERM` shutdown.
6. `apps/web`: Next.js UI consuming `/api/v1/*` through `/api/*` rewrites and verifying the `dokanmela_token` cookie via `jose` HS256 in Edge Middleware.

---

## 2. Background Pipeline & Retry Lifecycle

```mermaid
sequenceDiagram
  participant User
  participant API as apps/api
  participant Redis as Redis / BullMQ
  participant Worker as apps/worker
  participant Core as packages/core
  participant DB as PostgreSQL

  User->>API: POST /api/v1/discovery/search
  API->>DB: Create SearchJob (PENDING/QUEUED) + JobRun
  API->>Redis: Enqueue discover-{searchJobId}
  API-->>User: 202 Accepted

  Redis->>Worker: Deliver discovery job
  Worker->>Core: DiscoveryOrchestrator (OSM, Brave, Places Verify)
  Core->>DB: Dedup & upsert Lead, LeadSource, SearchJobLead
  Note over Core,DB: If ProviderQuota exhausted -> SearchJob.status = PARTIAL
  Worker->>Core: WebsiteCheckerService (SSRF-guarded + 24h Redis cache)
  Worker->>Core: ContactExtractor + ContactVerification
  Worker->>Core: AiLeadQualificationService (Pre-filter -> AiProviderChain)
  Worker->>Core: ScoringService (0-100 deterministic breakdown)
  Worker->>DB: Update SearchJob (COMPLETED/PARTIAL) & JobRun
```

### Partial Discovery Resumability

- Before invoking an external discovery provider, `ProviderQuota` checks configured daily caps (`OSM_DAILY_LIMIT`, `BRAVE_DAILY_LIMIT`, `PLACES_DAILY_LIMIT`) using Redis atomic counters with `AppSetting` fallback.
- If a provider's quota is exhausted, `DiscoveryOrchestrator` records the skip, finishes any remaining providers, and marks the `SearchJob` as `JobStatus.PARTIAL`.
- Triggering `POST /api/v1/discovery/jobs/:id/retry` enqueues `discover:${searchJobId}:run-${n}` and creates a new `JobRun`. `DedupService` prevents duplicate `Lead` or `SearchJobLead` rows during resumes.

### AI Qualification Pre-Filter, Fallback Chain & Retries

1. **Deterministic Pre-Filter:** `evaluateQualificationPreFilter` checks minimum public evidence before spending LLM tokens. Disqualified leads receive `Lead.qualificationStatus = FAILED` and finish without retrying.
2. **Evidence Hashing:** `AiLeadQualificationService` computes a SHA-256 hash of normalized public evidence (`computeQualificationEvidenceHash`). Unchanged evidence skips re-qualification unless `force: true` is supplied.
3. **Fallback Chain:** `AiProviderChain` executes configured providers in `AI_PROVIDER_ORDER` (e.g., `gemini,grok,openai`), pacing requests by `AI_CALL_DELAY_MS` and placing quota-exhausted (`429`) providers on cooldown (`AI_PROVIDER_COOLDOWN_SECONDS`). Bad-request (`4xx`) schema bugs halt the chain cleanly; `5xx`/timeouts/quota failures fall through to the next provider.
4. **Retryable Failure Handling:** If all configured AI providers fail, `Lead.qualificationStatus` remains `PENDING`, no fabricated AI fields are written, and `QualificationProcessor` throws `QualificationRetryableError` so BullMQ retries with exponential backoff.

---

## 3. Caching & Security Controls

### Fail-Open Redis Caching (`CacheService`)

| Key Pattern                         | TTL            | Bypass                            | Purpose                                                        |
| ----------------------------------- | -------------- | --------------------------------- | -------------------------------------------------------------- |
| `website-check:${normalizedDomain}` | `86400s` (24h) | `refresh: true` / `?refresh=true` | Avoids repeated HTTP/DNS probes for the same normalized domain |
| `analytics:overview`                | `60s`          | `?refresh=true`                   | Caches aggregate dashboard counts and score buckets            |

- If Redis is unreachable or throws, `CacheService` logs a warning and **fails open** so discovery, verification, and dashboard analytics continue normally.
- **Compliance rule:** Raw Brave Search and Google Places payloads are **never** stored in `CacheService`.

### Security & Audit Controls

- **Authentication:** HS256 JWT stored in HTTP-only `dokanmela_token` cookie (`getAuthCookieOptions`), verified identically in Express (`jsonwebtoken`) and Next.js Edge Middleware (`jose`). Supports email/password login, self-registration (`POST /api/v1/auth/register`, locked to `Role.MEMBER`), and Google OAuth 2.0 with cryptographic CSRF state cookie verification.
- **CSRF Protection:** `csrfProtection` enforces `Origin`/`Referer` allowlisting against `ALLOWED_ORIGINS` on cookie-authenticated mutations.
- **Security Headers:** `helmet()` + `securityHeaders()` enforce `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, and `Permissions-Policy`.
- **Distributed Rate Limiting:** `createLoginRateLimiter` uses `rate-limit-redis` backed by `REDIS_URL` with `passOnStoreError: true` (5 failed attempts per 15-minute window, ignoring successful logins).
- **SSRF Protection:** `SsrfGuard` + `SafeHttpService` block private/loopback/link-local/metadata IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.169.254`, etc.) and re-validate redirect hops.
- **CSV Formula Neutralization:** `sanitizeCsvCell` prefixes values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` before RFC 4180 quoting.
- **Audit Trail:** `auditLog` records sensitive mutations (lead status updates, notes, discovery job retries, user creation, CSV/Sheets exports) in `ActivityLog` with `userId`, `action`, `entityType`, `entityId`, `metadata`, and normalized client IP.

---

## 4. Third-Party Compliance References

- **OpenStreetMap:** Attributed in UI footer ([footer.tsx](apps/web/src/components/layout/footer.tsx)) and [README.md](README.md) with **"© OpenStreetMap contributors"**.
- **Brave Search Storage Policy:** [docs/compliance/search-storage-policy.md](docs/compliance/search-storage-policy.md).
- **Google Places Policy:** Verify-mode minimal fields (`places.id`, `places.websiteUri`), permanent Place ID (`LeadSource.externalId`), short-lived metadata TTL (`LeadSource.refreshAfter`), prototype Demo Key caveat requiring standard key & terms review for production.
- **AI Provider Privacy:** Strictly public business evidence only; zero user records, notes, or private logs leave the system; no training/data-sharing enabled.
