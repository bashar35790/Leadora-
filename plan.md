# DokanMela Lead Finder — Architectural Design & Implementation Plan (Approved)

> **System Name**: DokanMela Lead Finder  
> **Platform Purpose**: AI-powered internal lead-generation and qualification engine targeting Bangladeshi small and medium enterprises (SMEs) with active Facebook business presence lacking dedicated e-commerce websites.  
> **Codebase Target Directory**: `D:\AI Projects\AI Lead Generation Platform\` (Workspace Root)  
> **Architecture Style**: Monorepo (pnpm workspaces + Turborepo), Clean Architecture, Event-Driven Background Worker (BullMQ + Redis), Type-Safe REST API + Next.js App Router Dashboard.

---

## 1. System Overview & Core Objectives

DokanMela is an e-commerce SaaS platform enabling Bangladeshi retail businesses, boutiques, cosmetics shops, and consumer brands to launch branded e-commerce storefronts. In Bangladesh, tens of thousands of merchants operate primarily on Facebook and Instagram without independent transactional websites.

**DokanMela Lead Finder** discovers, verifies, qualifies, scores, and delivers high-intent sales leads to DokanMela's sales team.

### Primary Lead Criteria

1. **Location**: Bangladesh (Dhaka, Chattogram, Sylhet, Rajshahi, Khulna, etc.).
2. **Facebook Presence**: Verified active Facebook business page or commerce presence.
3. **Website Status**: `NO_WEBSITE_FOUND` (no independent branded e-commerce site detected through configured sources) or `UNKNOWN` (under-construction, broken, or timed-out domain).
4. **Public Contacts**: Public business phone (+880 E.164 format), business email, and WhatsApp contact details with explicit source URLs and timestamps.
5. **AI Qualification**: High DokanMela Fit Score calculated deterministically + qualitative pitch points and outreach angles generated via a provider fallback chain (Gemini, Grok, or env-configured OpenAI-compatible providers) in Bangla or English (selectable in Settings). AI runs only after a deterministic pre-filter and evidence-hash check pass; scoring never depends on which provider answered.

### Legal & Compliance Notice

- **Compliance Scope**: This application extracts and indexes publicly available business contact information exclusively for legitimate B2B sales development by DokanMela's direct sales representatives.
- **Prohibited Uses**: It is strictly forbidden to use this system for automatic mass unsolicited spamming, private data scraping, or bypassing access barriers/login screens.
- **Regulatory Context**: Respect applicable Bangladesh data protection norms, telecom guidelines regarding B2B outreach, and the Terms of Service of Google Maps Platform, OpenStreetMap / Overpass (ODbL), Brave Search, AI providers, and Meta.
- **Compliance Documentation**: Dedicated compliance policies reside in `docs/compliance/`.

---

## 2. Monorepo & Directory Structure (`D:\AI Projects\AI Lead Generation Platform\`)

All frontend, backend, worker, shared packages, and database configurations reside directly in the root workspace directory without unnecessary sub-nesting.

```
.
├── .env.example                   # Includes USE_MOCK_PROVIDERS=true, API_PORT=5000, JWT_SECRET, etc.
├── .gitignore
├── .nvmrc                         # Pinned to Node 22
├── docker-compose.yml             # Postgres 16, Redis 7
├── package.json                   # Root pnpm workspace config (engines >= 22)
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── turbo.json                     # Turborepo task pipeline
├── tsconfig.base.json
├── plan.md
├── execution-plan.md
├── README.md
│
├── apps/
│   ├── api/                       # Express REST API (v1)
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── config/            # Env validation with Zod (API_PORT, GEMINI_MODEL, etc.)
│   │       ├── controllers/       # HTTP request handlers (Leads, Auth, Discovery, Analytics, Settings)
│   │       ├── middleware/        # Auth (JWT cookie HS256), CSRF, rate limiting, error handling
│   │       ├── routes/            # Versioned v1 routes
│   │       └── server.ts          # Express bootstrapping
│   │
│   ├── worker/                    # BullMQ Background Processing Service
│   │   ├── Dockerfile             # Note: Lean base image; Playwright if ENABLE_BROWSER_INSPECTION=true
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── config/            # Redis & worker config
│   │       ├── processors/        # Queue job processors (discovery, verify, qualify, export)
│   │       ├── queues/            # Queue definitions and deterministic scheduler
│   │       └── index.ts           # Worker daemon entry
│   │
│   └── web/                       # Next.js 15 App Router Frontend
│       ├── Dockerfile
│       ├── package.json
│       ├── tsconfig.json
│       ├── next.config.ts         # Proxies /api/* to backend using API_PORT (same-origin cookies)
│       ├── tailwind.config.ts     # Configured with Noto Sans Bengali fallback font
│       ├── components.json        # shadcn/ui config
│       ├── src/
│       │   ├── app/               # App Router pages & layouts (English UI)
│       │   │   ├── (auth)/        # Login only (public registration disabled)
│       │   │   ├── (dashboard)/   # Admin layout with navy sidebar
│       │   │   │   ├── page.tsx               # Analytics overview
│       │   │   │   ├── discovery/page.tsx     # Find leads / run discovery with live progress
│       │   │   │   ├── leads/
│       │   │   │   │   ├── page.tsx           # Lead data table, filters, bulk export & bulk status
│       │   │   │   │   └── [id]/page.tsx      # Lead detail, AI audit, notes, activity
│       │   │   │   ├── jobs/page.tsx          # Background search history & retry
│       │   │   │   ├── users/page.tsx         # User management (ADMIN only)
│       │   │   │   └── settings/page.tsx      # API configs, Sheets auth, AI language toggle (bn/en)
│       │   │   └── api/                   # Route proxy handlers
│       │   ├── components/        # UI components (shadcn/ui + custom)
│       │   ├── hooks/             # TanStack Query & state hooks
│       │   ├── middleware.ts      # Edge middleware verifying HS256 JWT via jose
│       │   └── lib/               # API clients, utils, formatters
│
├── packages/
│   ├── db/                        # Database Client Package
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── prisma/
│   │   │   ├── schema.prisma      # 15 Models including AppSetting
│   │   │   ├── migrations/
│   │   │   └── seed.ts            # First Admin seed (aborts if default pw in prod) & BD mock leads
│   │   └── src/
│   │       └── index.ts           # Exports typed prisma client singleton
│   │
│   ├── core/                      # Shared Business Logic & Domain Services
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts       # Mocked Prisma client unit test runner
│   │   └── src/
│   │       ├── services/          # Dedup, WebsiteChecker, SafeHttp, ContactExtractor, Scoring, DiscoveryOrchestrator, ProviderQuota, AI, Ingestion, Cache
│   │       ├── providers/         # OSM Overpass, Google Places (verify mode), Brave Search, Gemini, Grok, OpenAI-compatible, Mock, Sheets, ProviderFactory
│   │       ├── utils/             # SSRF guard, Facebook URL normalizer
│   │       └── index.ts
│   │
│   ├── shared/                    # Shared Types, Zod Schemas, Scoring Constants
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts       # Unit tests for phone, string normalization, schemas
│   │   └── src/
│   │       ├── constants/         # Lead scores, BD phone regex, PARKED_DOMAIN_KEYWORDS, cities
│   │       ├── schemas/           # Request/response validation schemas
│   │       ├── types/             # Domain model interfaces & enums
│   │       └── index.ts
│   │
│   └── config/                    # Shared ESLint, Prettier, TypeScript configs
│       ├── eslint-preset.js
│       └── package.json
│
└── docs/
    └── compliance/                # Third-party API terms, data retention & storage policies
```

---

## 3. Technology Stack & Component Responsibilities

| Tier / Module               | Technology                                                                                                                                                                                                                                                                                                                                  | Rationale & Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Monorepo Manager**        | pnpm + Turborepo                                                                                                                                                                                                                                                                                                                            | High-performance caching, cross-package dependency resolution, single lockfile.                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Frontend UI**             | Next.js 15 (App Router), Tailwind CSS, shadcn/ui, Lucide React                                                                                                                                                                                                                                                                              | English SaaS interface, responsive tables, modern dashboard styling (dark navy sidebar + crisp white canvas). Noto Sans Bengali fallback font.                                                                                                                                                                                                                                                                                                                                                |
| **Frontend State & Charts** | TanStack Query v5, Recharts, React Hook Form, Zod                                                                                                                                                                                                                                                                                           | Resilient server cache invalidation, live polling for discovery jobs, visual score distributions.                                                                                                                                                                                                                                                                                                                                                                                             |
| **Backend API**             | Node.js 22 LTS, Express.js, TypeScript                                                                                                                                                                                                                                                                                                      | Modular REST controllers, middleware pipelines, strict input validation via Zod, rate limiting on auth endpoints.                                                                                                                                                                                                                                                                                                                                                                             |
| **Authentication & CSRF**   | Backend JWT (HS256) stored in `httpOnly`, `SameSite=lax` cookie (`secure` only when `NODE_ENV=production`). Next.js proxies `/api/*` to API (same-origin). Edge middleware validates signature using `jose` with `HS256`. CSRF protection via Origin header validation and JSON-only Content-Type enforcement. Only ADMIN can create users. |
| **Database & ORM**          | PostgreSQL 16 + Prisma ORM in `packages/db`                                                                                                                                                                                                                                                                                                 | Relational data integrity, UUID keys, nullable unique constraints, 15 models, many-to-many join tracking, migration versioning. Production seed guard.                                                                                                                                                                                                                                                                                                                                        |
| **Domain Logic**            | `packages/core`                                                                                                                                                                                                                                                                                                                             | Shared business services, deduplication cascade (with OSM ID and distance-aware fuzzy match), SSRF guard, safe HTTP probe, `DiscoveryOrchestrator`, `ProviderQuota`, AI provider fallback chain (`AiProviderChain`), scoring calculator, Redis `CacheService`, and generalized provider factory.                                                                                                                                                                                              |
| **Caching Layer**           | Redis 7 + `CacheService` in `packages/core`                                                                                                                                                                                                                                                                                                 | Fail-open Redis caching layer with bypass support (`?refresh=true`): website check results (TTL 24h), analytics overview (TTL 60s), AI qualification evidence hash check. Also stores `ProviderQuota` daily counters and per-provider cooldown markers (operational data, not search results) with `AppSetting` fallback. Raw provider search queries are not cached until storage terms verified; Google Places non-ID fields are only short-lived cache entries governed by `refreshAfter`. |
| **Async Queues**            | Redis 7 + BullMQ                                                                                                                                                                                                                                                                                                                            | Non-blocking execution with deterministic job IDs (`discover:${jobId}`), retry with exponential backoff, isolated `browser` inspection queue. On-demand lead qualification returns 202 Accepted. Discovery jobs skipped by an exhausted `ProviderQuota` are marked `PARTIAL` and resumable next day; qualification jobs whose AI providers all fail leave the lead `PENDING` and retry with exponential backoff.                                                                              |
| **AI Engine**               | `@google/genai` SDK (Gemini), xAI OpenAI-compatible API (Grok), generic OpenAI-compatible provider, `AiProviderChain`                                                                                                                                                                                                                       | One `qualify(input)` interface validated by the same Zod schema. Providers are configured through env (`AI_PROVIDER_ORDER`, keys, models, base URLs; no hardcoded model names); missing keys are skipped. Fallback on 429/quota, 5xx, timeouts, and schema failures; no fallback on bad-request 4xx (logged as bug). Per-provider cooldown via `ProviderQuota` (default 1 hour). Only public business evidence is sent. Language toggle (`bn` / `en`) in Settings.                            |
| **Places Discovery**        | Google Places API (New) — verify mode                                                                                                                                                                                                                                                                                                       | Prototype uses a Maps Demo Key (subject to Google demo-key terms and per-API daily limits); production requires a standard key and terms review. Runs only in "verify mode" for leads from other sources: search by name + area, field mask `places.id`, `places.websiteUri`. Place ID is retained permanently in `LeadSource.externalId`; all other Places fields are short-lived cache refreshed by `refreshAfter` and are never part of our long-term lead database.                       |
| **OSM Discovery**           | OpenStreetMap Overpass API (ODbL)                                                                                                                                                                                                                                                                                                           | `OsmOverpassProvider` queries `shop=clothes\|boutique\|cosmetics\|shoes\|gift` etc. only by small named areas (e.g. Mirpur 1, Mirpur 10, Dhanmondi), never all of Dhaka at once. One request at a time with delay, timeout, and retry/backoff. Maps `name`, `phone`/`contact:phone`, `website`/`contact:website`, `contact:facebook`, `lat`/`lon`; stores `provider=OSM` with `osmId`. OSM data may be stored with attribution "© OpenStreetMap contributors".                                |
| **Web Search Provider**     | Brave Search API (with WebSearchProvider abstraction)                                                                                                                                                                                                                                                                                       | Finds Facebook page URLs and website candidates. Results are transient and never cached or persisted raw; Task 3.6 storage-terms audit remains mandatory (`docs/compliance/search-storage-policy.md`).                                                                                                                                                                                                                                                                                        |
| **Provider Quota**          | `ProviderQuota` service in `packages/core` (Redis + `AppSetting` fallback)                                                                                                                                                                                                                                                                  | Daily counters per provider with limits from env (`PLACES_DAILY_LIMIT`, `BRAVE_DAILY_LIMIT`, `OSM_DAILY_LIMIT`, etc.); exhausted providers are skipped gracefully, the search job is marked `PARTIAL`, and can resume the next day. Also tracks AI provider cooldown windows. Google demo-key limits are never hardcoded.                                                                                                                                                                     |
| **Website Verification**    | Node.js `dns.promises`, native fetch, Playwright (Headless Chromium)                                                                                                                                                                                                                                                                        | Safe HTTP probe + SSRF firewall. Playwright isolated to optional queue (`ENABLE_BROWSER_INSPECTION=false` by default).                                                                                                                                                                                                                                                                                                                                                                        |
| **Export Service**          | Google Sheets API v4 (Google APIs SDK) & CSV                                                                                                                                                                                                                                                                                                | Service account OAuth2 JWT authentication, idempotent append, audit log creation, CSV export fallback with formula injection neutralization.                                                                                                                                                                                                                                                                                                                                                  |

---

## 4. Complete Revised Database Schema Design (15 Prisma Models)

Located in `packages/db/prisma/schema.prisma`:

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

enum Role {
  ADMIN
  MEMBER
}

enum LeadStatus {
  NEW
  REVIEWED
  CONTACTED
  INTERESTED
  NOT_INTERESTED
  CONVERTED
  REJECTED
}

enum WebsiteStatus {
  HAS_WEBSITE
  NO_WEBSITE_FOUND
  UNKNOWN
}

enum QualificationStatus {
  PENDING
  QUALIFIED
  FAILED
}

enum VerificationStatus {
  VERIFIED
  UNVERIFIED
  NOT_FOUND
  INVALID
}

enum ContactType {
  PHONE
  EMAIL
  WHATSAPP
  CONTACT_PAGE
}

enum JobType {
  DISCOVER_BUSINESSES
  SEARCH_FACEBOOK_PAGES
  CHECK_WEBSITES
  EXTRACT_CONTACTS
  QUALIFY_LEADS
  EXPORT_TO_GOOGLE_SHEETS
}

enum JobStatus {
  PENDING
  ACTIVE
  COMPLETED
  FAILED
  CANCELLED
  PARTIAL // quota-exhausted provider skipped; resumable next day
}

enum JobStage {
  QUEUED
  DISCOVERING
  VERIFYING
  EXTRACTING
  QUALIFYING
  EXPORTING
  DONE
}

model User {
  id           String          @id @default(uuid())
  email        String          @unique
  passwordHash String
  name         String
  role         Role            @default(MEMBER)
  createdAt    DateTime        @default(now())
  updatedAt    DateTime        @updatedAt
  searchJobs   SearchJob[]
  exportLogs   ExportHistory[]
  notes        LeadNote[]
  activityLogs ActivityLog[]
}

model SearchJob {
  id                    String          @id @default(uuid())
  status                JobStatus       @default(PENDING)
  stage                 JobStage        @default(QUEUED)
  category              String
  location              String
  keywords              String[]
  leadLimit             Int             @default(50)
  requireFacebook       Boolean         @default(true)
  requirePhone          Boolean         @default(false)
  noWebsiteOnly         Boolean         @default(true)
  includeUnknownWebsite Boolean         @default(false)
  progress              Int             @default(0) // 0 - 100
  totalFound            Int             @default(0)
  qualifiedCount        Int             @default(0)
  errorMessage          String?
  startedAt             DateTime?
  completedAt           DateTime?
  createdById           String
  createdBy             User            @relation(fields: [createdById], references: [id])
  jobRuns               JobRun[]
  leads                 SearchJobLead[]
  createdAt             DateTime        @default(now())
  updatedAt             DateTime        @updatedAt

  @@index([status, createdAt])
  @@index([stage])
}

model JobRun {
  id           String    @id @default(uuid())
  searchJobId  String
  searchJob    SearchJob @relation(fields: [searchJobId], references: [id], onDelete: Cascade)
  jobType      JobType
  bullmqJobId  String    // Deterministic ID e.g. discover:${searchJobId}
  status       JobStatus @default(PENDING)
  attempts     Int       @default(0)
  errorMessage String?
  errorStack   String?
  startedAt    DateTime?
  finishedAt   DateTime?
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt

  @@unique([searchJobId, bullmqJobId])
  @@index([bullmqJobId])
}

model SearchJobLead {
  id           String    @id @default(uuid())
  searchJobId  String
  searchJob    SearchJob @relation(fields: [searchJobId], references: [id], onDelete: Cascade)
  leadId       String
  lead         Lead      @relation(fields: [leadId], references: [id], onDelete: Cascade)
  isNew        Boolean   @default(true) // true if this job first discovered the lead
  discoveredAt DateTime  @default(now())

  @@unique([searchJobId, leadId])
  @@index([leadId])
  @@index([searchJobId])
}

model Lead {
  id                    String             @id @default(uuid())
  businessName          String
  normalizedName        String             // Unicode NFC, lowercased, punctuation-stripped (handles Bangla)
  category              String
  location              String
  address               String?
  city                  String?
  status                LeadStatus         @default(NEW)
  firstDiscoveredByJobId String?           // ID of the job that first discovered this lead
  latitude              Float?             // From OSM (lat) or public business coordinates
  longitude             Float?             // From OSM (lon) or public business coordinates
  osmId                 String?            @unique // OpenStreetMap element ID (e.g. node/way/relation id)
  qualificationStatus   QualificationStatus @default(PENDING) // PENDING = awaiting AI or retry; QUALIFIED = AI success; FAILED = pre-filter/terminal failure

  // Facebook Discovery (Canonical format e.g. https://facebook.com/<slug-or-id>)
  facebookUrl           String?            @unique
  facebookPageId        String?
  hasActiveFacebook     Boolean            @default(false)

  // Website Discovery & Status
  websiteUrl            String?
  normalizedDomain      String?            @unique // e.g. brandname.com (naked domain or subdomain)
  websiteStatus         WebsiteStatus      @default(UNKNOWN)
  websiteCheckedAt      DateTime?

  // Contact Normalization (E.164 BD format)
  normalizedPhone       String?            @unique // e.g. +88017XXXXXXXX

  // Aggregated Score
  totalScore            Int                @default(0) // 0 to 100

  // Relations
  searchJobs            SearchJobLead[]
  contacts              LeadContact[]
  sources               LeadSource[]
  scoreBreakdown        LeadScore?
  aiQualification       AiQualification?
  notes                 LeadNote[]
  exportLogs            ExportLeadItem[]

  createdAt             DateTime           @default(now())
  updatedAt             DateTime           @updatedAt

  @@index([normalizedName, city])
  @@index([totalScore(sort: Desc)])
  @@index([status])
  @@index([websiteStatus])
  @@index([qualificationStatus])
  @@index([firstDiscoveredByJobId])
  // Model count stays 15; only fields/enums adjusted.
}

model LeadContact {
  id                 String             @id @default(uuid())
  leadId             String
  lead               Lead               @relation(fields: [leadId], references: [id], onDelete: Cascade)
  type               ContactType        // PHONE, EMAIL, WHATSAPP, CONTACT_PAGE
  value              String             // e.g. +8801700000000 or email@domain.com
  verificationStatus VerificationStatus @default(UNVERIFIED)
  sourceUrl          String             // Mandatory public source URL
  extractedAt        DateTime           @default(now())

  @@unique([leadId, type, value])
  @@index([leadId])
}

model LeadSource {
  id           String    @id @default(uuid())
  leadId       String
  lead         Lead      @relation(fields: [leadId], references: [id], onDelete: Cascade)
  provider     String    // OSM, GOOGLE_PLACES, BRAVE_SEARCH, META_API, DIRECT_PROBE
  externalId   String?   // e.g. Google Place ID or OSM ID (permanently retained)
  sourceUrl    String?
  metadata     Json?     // Non-sensitive evidence; Places non-ID fields only as short-lived cache
  collectedAt  DateTime  @default(now())
  refreshAfter DateTime? // TTL tracking for short-lived Places cache compliance

  @@index([leadId, provider])
  @@index([externalId])
}

model LeadScore {
  id                   String   @id @default(uuid())
  leadId               String   @unique
  lead                 Lead     @relation(fields: [leadId], references: [id], onDelete: Cascade)
  activeFacebookScore  Int      @default(0) // max 20
  noWebsiteScore       Int      @default(0) // max 30 (10 for UNKNOWN)
  phoneAvailableScore  Int      @default(0) // max 15
  emailAvailableScore  Int      @default(0) // max 15
  productActivityScore Int      @default(0) // max 10 (deterministic evidence verification)
  onlineOrderingScore  Int      @default(0) // max 10 (deterministic evidence verification)
  totalScore           Int      @default(0) // sum <= 100
  calculatedAt         DateTime @default(now())
}

model AiQualification {
  id                      String   @id @default(uuid())
  leadId                  String   @unique
  lead                    Lead     @relation(fields: [leadId], references: [id], onDelete: Cascade)
  businessSummary         String
  identifiedProducts      String[]
  hasProductShowcase      Boolean  @default(false)
  productEvidenceSnippet  String?
  productEvidenceUrl      String?
  hasOnlineOrdering       Boolean  @default(false)
  orderingEvidenceSnippet String?
  orderingEvidenceUrl     String?
  dokanMelaFitPitch       String
  recommendedOutreach     String   // Suggested pitch angle in Bangla or English
  outreachLanguage        String   @default("bn") // "bn" or "en"
  providerName            String?  // AI provider that produced this record (e.g. gemini, grok, openai_compat, mock)
  modelName               String?  // Model resolved from env at call time (never hardcoded)
  evidenceHash            String?  // SHA-256 hash of public evidence to skip unchanged re-qualifications
  rawModelResponse        Json?
  qualifiedAt             DateTime @default(now())
}

model LeadNote {
  id        String   @id @default(uuid())
  leadId    String
  lead      Lead     @relation(fields: [leadId], references: [id], onDelete: Cascade)
  userId    String
  user      User     @relation(fields: [userId], references: [id])
  text      String
  createdAt DateTime @default(now())

  @@index([leadId, createdAt])
}

model ActivityLog {
  id         String   @id @default(uuid())
  userId     String?
  user       User?    @relation(fields: [userId], references: [id], onDelete: SetNull)
  action     String   // e.g. LEAD_CREATED, LEAD_QUALIFIED, STATUS_UPDATED, EXPORTED
  entityType String   // e.g. LEAD, SEARCH_JOB, EXPORT
  entityId   String
  metadata   Json?
  ipAddress  String?
  createdAt  DateTime @default(now())

  @@index([entityType, entityId])
  @@index([createdAt])
  @@index([userId])
}

model ExportHistory {
  id            String           @id @default(uuid())
  spreadsheetId String
  sheetName     String
  totalExported Int
  createdById   String
  createdBy     User             @relation(fields: [createdById], references: [id])
  exportedLeads ExportLeadItem[]
  createdAt     DateTime         @default(now())
}

model ExportLeadItem {
  id            String        @id @default(uuid())
  exportId      String
  exportHistory ExportHistory @relation(fields: [exportId], references: [id], onDelete: Cascade)
  leadId        String
  lead          Lead          @relation(fields: [leadId], references: [id], onDelete: Cascade)
  exportedAt    DateTime      @default(now())

  @@unique([exportId, leadId])
}

model SearchKeyword {
  id          String   @id @default(uuid())
  keyword     String   @unique
  category    String
  suggestedBy String   @default("SYSTEM")
  usageCount  Int      @default(0)
  createdAt   DateTime @default(now())
}

model AppSetting {
  key         String   @id
  value       Json
  updatedById String?
  updatedAt   DateTime @updatedAt
}
```

---

## 5. Architectural Components & Service Design

### 5.1 Deduplication Architecture & DedupService (`packages/core`)

Postgres permits multiple `NULL` values in single-column unique constraints. We apply nullable unique constraints on:

- `facebookUrl` (canonicalized format e.g. `https://facebook.com/aarongbd`)
- `normalizedDomain` (canonicalized naked host e.g. `boutiquexyz.com`)
- `normalizedPhone` (standardized E.164 e.g. `+8801711000000`)
- `osmId` (OpenStreetMap element identifier, e.g. `node/123456789`)

The application layer `DedupService` implements an ordered matching cascade:

1. **Google Place ID**: If an existing lead matches `LeadSource.externalId` with provider `GOOGLE_PLACES`, match immediately (Place ID is retained permanently per Google policy).
2. **OSM ID**: If candidate's `osmId` (or `LeadSource.externalId` with provider `OSM`) matches an existing lead, match immediately.
3. **Canonical Facebook URL**: If candidate's canonical Facebook URL matches existing `facebookUrl`, match.
4. **Canonical Domain**: If candidate's naked domain matches existing `normalizedDomain`, match.
5. **E.164 Phone Number**: If candidate's normalized phone matches existing `normalizedPhone`, match.
6. **Fuzzy Name + Distance Check**: Secondary service-layer fuzzy check:
   - Normalize string using Unicode NFC normalization.
   - Strip punctuation using Unicode property escapes `[\p{P}\p{S}]` (retaining Bangla alphanumeric characters `\p{L}\p{N}`).
   - Lowercase and collapse whitespace.
   - If similarity >= 0.88 **and** both candidates have coordinates, compute Haversine distance and require the same resolved city **and** distance under about **150 m**.
   - If coordinates are unavailable for either candidate, fall back to similarity >= 0.88 within the same resolved city (mark as potential duplicate / associate source rather than inserting a duplicate record).
7. **Concurrency & Race Condition Handling**:  
   If a race condition occurs during concurrent insertions, `DedupService` catches Prisma `P2002` unique constraint violations (including the `osmId` unique index) and cleanly redirects execution to the merge/associate existing lead path instead of throwing an unhandled exception.

---

### 5.2 Discovery Orchestration, OpenStreetMap Overpass & Provider Quota (`packages/core`)

**Discovery flow:**

```
SearchJob (category, area, keywords)
        │
        ▼
DiscoveryOrchestrator (packages/core)
        │  checks ProviderQuota before each provider call
        ├──► OsmOverpassProvider (DiscoveryProvider)  ── small named areas only
        │      shop=clothes|boutique|cosmetics|shoes|gift etc.
        │      tags: name, phone/contact:phone, website/contact:website,
        │            contact:facebook, lat/lon  → provider=OSM, osmId
        │
        ├──► BraveSearchProvider (DiscoveryProvider / web search)
        │      transient results → Facebook page URLs + website candidates
        │      (never cached or stored raw; Task 3.6 storage-terms audit)
        │
        └──► MockDiscoveryProvider (when USE_MOCK_PROVIDERS=true)
               covers both OSM-style and Places-style results
        │
        ▼
Merge all candidates through DedupService cascade
(Place ID > osmId > Facebook URL > domain > phone > fuzzy name + distance ≤ ~150 m, same city)
        │
        ▼
Google Places verify mode (for leads from other sources only)
        │  search name + area, read websiteUri only; persist Place ID + refreshAfter
        ▼
DiscoveryIngestionService → SearchJobLead(isNew) + LeadSource records
        │
        ├── provider exhausted (quota) → skip gracefully; job marked PARTIAL, resumable next day
        └── attribution stored for OSM: "© OpenStreetMap contributors"
```

- **`OsmOverpassProvider`**: Implements `DiscoveryProvider`. Queries the Overpass API by **small named areas** (e.g. Mirpur 1, Mirpur 10, Dhanmondi) — never all of Dhaka at once. Maps tags `name`, `phone` / `contact:phone`, `website` / `contact:website`, `contact:facebook`, `lat` / `lon`. Stores `provider=OSM` with `osmId`. Strictly one HTTP request at a time with an inter-request delay, request timeout, and bounded retry with exponential backoff. OSM data (ODbL) may be stored with attribution.
- **`DiscoveryOrchestrator`**: Runs the enabled providers in order, merges results through `DedupService`, runs Google Places verify mode for non-Google leads, and hands results to `DiscoveryIngestionService`. Respects `ProviderQuota`; when a provider is skipped for the day the job is marked `PARTIAL` and can be retried/resumed next day after daily counters reset (dedup makes re-runs idempotent).
- **`ProviderQuota` service**: Redis-backed daily counters per provider (keyed by day) with `AppSetting` fallback when Redis is unavailable. Limits come from env (`PLACES_DAILY_LIMIT`, `BRAVE_DAILY_LIMIT`, `OSM_DAILY_LIMIT`, optional AI limits, etc.) — Google demo-key limits are never hardcoded because they can change. Exposes exhaustion checks / graceful skip and per-provider cooldown tracking used by `AiProviderChain`. If both Redis and `AppSetting` are unavailable, the provider is skipped to avoid quota overruns. It stores operational counters/cooldowns only, never search result content.

---

### 5.3 Google Places Verify Mode & Data Retention (`packages/core`)

- **Prototype vs Production key**: Prototype uses a Google Maps Demo Key in `GOOGLE_PLACES_API_KEY` (subject to Google's demo-key terms and per-API daily limits). Production requires a standard Google Maps Platform key and a terms review. Demo-key limits are never hardcoded into env defaults or application logic.
- **Verify mode only**: For a lead discovered by another source (OSM, Brave, mock), Google Places Text Search runs using business name + area. The request uses a minimal field mask (`places.id`, `places.websiteUri`) and reads `websiteUri` only to decide whether an independent website exists. It does not act as a primary lead-discovery source.
- **Persistence policy**: `Place ID` is persisted permanently (`LeadSource.externalId` with provider `GOOGLE_PLACES`, and matched by `DedupService`). `refreshAfter` is set as TTL metadata. Any non-ID Places fields are treated as short-lived cache and refreshed/purged at `refreshAfter`; Google name, phone, and address are never stored as long-term lead database fields. Website status decisions and source attribution remain deterministic.

---

### 5.4 Website Verification Engine & Status Classification (`packages/core`)

The `WebsiteCheckerService` evaluates candidate URLs through a strict multi-step diagnostic pipeline:

```
Candidate Discovery Pipeline:
[ Google Places / Brave Search / Facebook Page Info ]
                     │
                     ▼
             Candidate URL found?
             ├── NO ──► NO_WEBSITE_FOUND (Confidence: No candidate discovered)
             └── YES
                  │
                  ▼
         Is Social / Marketplace?
    (facebook.com, instagram.com, tiktok.com,
     daraz.com.bd, bikroy.com, youtube.com)
             ├── YES ─► NO_WEBSITE_FOUND (Social/market link only; recorded as evidence)
             └── NO
                  │
                  ▼
         SSRF & Network Probe
    (Safe DNS lookup, private IP block, HTTP HEAD/GET)
             ├── DNS NXDOMAIN / Parked / Expired ─► NO_WEBSITE_FOUND (Evidence saved)
             ├── Timeout / 5xx / Network Error ──► UNKNOWN (Could not verify)
             └── 200 OK + Valid HTML + Brand ────► HAS_WEBSITE (Verified independent site)
```

- **Classification Rules**:
  - `NO_WEBSITE_FOUND`: No candidate website URL discovered through any configured source; OR candidate is exclusively a social media/marketplace link (Facebook, Instagram, TikTok, Daraz, Bikroy); OR domain lookup returns `NXDOMAIN`; OR response body contains any keyword from `PARKED_DOMAIN_KEYWORDS`.
  - `UNKNOWN`: Candidate URL exists but HTTP probe timed out (>5,000ms), failed TLS handshake, or returned 5xx server errors.
  - `HAS_WEBSITE`: Candidate domain resolves to a public IP, responds HTTP 200/3xx, serves valid HTML with non-empty `<title>`, does NOT match parked domain keywords, and business name tokens match title/meta tags.
- **Product Definition & UI Copy**: In UI copy and documentation, `NO_WEBSITE_FOUND` is explicitly labeled: _"No independent website discovered through configured sources"_, never presented as absolute proof of non-existence.
- **Filters**: "No website only" matches `NO_WEBSITE_FOUND` by default, with an optional checkbox: `[ ] Include UNKNOWN website status`.
- **SSRF Protections**: Resolves DNS via `dns.promises.lookup()`, blocks RFC 1918 subnets, loopback, link-local / cloud metadata (`169.254.169.254`), restricts protocols to `http:` and `https:`, enforces 5s timeout, max 3 redirects, and max 2MB response size limit.

---

### 5.5 Redis Caching Architecture & CacheService (`packages/core`)

To maximize throughput and prevent unnecessary outbound network traffic:

- **`CacheService` in `packages/core`**: Implements fail-open Redis caching. If Redis is unavailable or fails, operations continue smoothly without throwing.
- **Cache Invalidation & Bypass**: Every cached endpoint and service respects `?refresh=true` to force a cache bypass.
- **Cache Targets & Policies**:
  1. **Website Verification Results**: Key `website-check:${normalizedDomain}`, TTL 24 hours (`86400s`).
  2. **Analytics Overview**: Key `analytics:overview`, TTL 60 seconds.
  3. **AI Qualification**: No fixed TTL cache; instead, evidence changes are tracked via SHA-256 hash (`evidenceHash`). If public evidence has not changed since the last qualification, the AI call is skipped.
  4. **Provider Raw Search Results**: Raw queries to Brave Search and Google Places are **not** cached in Redis until explicit compliance reviews are completed in `docs/compliance/search-storage-policy.md`. Google Places verify-mode fields other than Place ID are kept only as short-lived cache entries governed by `LeadSource.refreshAfter`.
  5. **Provider Quota & Cooldowns**: `ProviderQuota` stores daily counters per provider (`quota:{provider}:{day}`) and cooldown markers (`cooldown:{provider}`) in Redis with `AppSetting` fallback. These are operational values, not cached search results.

---

### 5.6 AI Qualification Pre-Filter, Provider Fallback Chain & Privacy (`packages/core`)

**Qualification flow:**

```
Lead
  │
  ▼
Deterministic Pre-Filter (no AI call if rejected)
  ├─ Facebook URL present?                NO ─► qualificationStatus = FAILED
  ├─ websiteStatus != HAS_WEBSITE?        NO ─► qualificationStatus = FAILED
  └─ at least one public phone?           NO ─► qualificationStatus = FAILED
  │ YES
  ▼
Build privacy-safe QualificationInput (name, category, public snippets, source URLs only)
  │
  ├─ SHA-256 evidenceHash unchanged? ──► skip AI call (keep existing qualification)
  ▼
AiProviderChain (ordered by AI_PROVIDER_ORDER, e.g. gemini,grok)
  ├─ provider missing key/model/config ─────► skip provider (not an error)
  ├─ provider in cooldown (ProviderQuota) ──► skip provider
  ├─ 429 / quota error ──► bounded 429 backoff, set provider cooldown (default 1h), fall through
  ├─ 5xx / timeout ─────────────────────────► fall through
  ├─ output fails shared Zod validation ────► count as failure, fall through
  └─ bad-request 4xx ───────────────────────► DO NOT fall through; log as bug, stop chain
  │
  ▼
Any provider returned valid QualificationJson?
  ├─ YES ─► Zod validate → persist AiQualification (incl. providerName, modelName,
  │          evidenceHash) → Lead.qualificationStatus = QUALIFIED → deterministic scoring
  └─ NO  ─► Lead.qualificationStatus = PENDING; no AI fields invented/defaulted;
             throw retryable error → BullMQ retries later with exponential backoff
```

- **Single provider interface**: Every AI provider (Gemini, Grok, generic OpenAI-compatible, mock) implements `qualify(input) -> QualificationJson`, validated by the same shared Zod schema. Invalid output counts as a provider failure.
- **Providers**:
  - `GeminiProvider` using `@google/genai`, config from `GEMINI_API_KEY` + `GEMINI_MODEL`.
  - `GrokProvider` using xAI's OpenAI-compatible API, config from `XAI_API_KEY`, `XAI_BASE_URL`, `XAI_MODEL`.
  - Generic `OpenAiCompatibleProvider` configured entirely through env (`OPENAI_COMPAT_NAME`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL`) so other free-tier providers can be added without code changes.
  - No provider contains a hardcoded model name. A provider without a key (or required config) is skipped, not treated as an error.
- **Cooldown & pacing**: After a quota error a provider enters cooldown tracked via `ProviderQuota` (default 1 hour, configurable via `AI_PROVIDER_COOLDOWN_SECONDS`). A per-call delay (`AI_CALL_DELAY_MS`) separates outbound AI calls; providers apply bounded exponential backoff on 429.
- **Failure state**: If all providers fail, the lead remains `PENDING` and the BullMQ qualification job retries with exponential backoff. Pre-filter rejection marks the lead `FAILED` without calling AI. Non-retryable bad-request 4xx is logged as a bug, does not fall through, and marks the lead `FAILED`.
- **Privacy**: Providers receive only public business evidence — business name, category, public snippets, and source URLs — never user data, internal notes, or activity history. No AI provider data-sharing/training program is enabled (documented in README and `docs/compliance/`).
- **Scoring independence**: The deterministic scoring matrix consumes only persisted lead evidence and AI boolean/snippet evidence fields; it never depends on which provider or model answered.
- **Audit fields**: `AiQualification.providerName` and `AiQualification.modelName` record which provider/model produced the result and are shown on the lead details page.

---

### 5.7 Deterministic Lead Scoring Matrix & AI Evidence Validation

Scoring is strictly deterministic and independent of which AI provider answered. The AI model is strictly prohibited from generating numerical scores.

| Criterion                           | Points  | Strict Deterministic Rule                                                                                                                                                                                                                 |
| ----------------------------------- | :-----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Active Facebook Presence**        |   20    | Awarded if `lead.hasActiveFacebook === true` (verified canonical Facebook URL exists).                                                                                                                                                    |
| **No Independent Website**          |   30    | Awarded if `lead.websiteStatus === NO_WEBSITE_FOUND`.<br>_If `lead.websiteStatus === UNKNOWN`, awards 10 points._                                                                                                                         |
| **Public Business Phone**           |   15    | Awarded if a valid E.164 BD phone (`+8801...`) exists in `LeadContact` with `verificationStatus !== INVALID`.                                                                                                                             |
| **Public Business Email**           |   15    | Awarded if a valid RFC 5322 email exists in `LeadContact` with `verificationStatus !== INVALID`.                                                                                                                                          |
| **Product-Related Retail Activity** |   10    | AI returns `hasProductShowcase: boolean`, `productEvidenceSnippet: string?`, `productEvidenceUrl: string?`.<br>**Scorer awards 10 points ONLY if `hasProductShowcase === true` AND `productEvidenceSnippet` is non-empty.** Otherwise 0.  |
| **Online Ordering Evidence**        |   10    | AI returns `hasOnlineOrdering: boolean`, `orderingEvidenceSnippet: string?`, `orderingEvidenceUrl: string?`.<br>**Scorer awards 10 points ONLY if `hasOnlineOrdering === true` AND `orderingEvidenceSnippet` is non-empty.** Otherwise 0. |
| **Total Maximum Score**             | **100** | Stored in `LeadScore` record and `Lead.totalScore`.                                                                                                                                                                                       |

---

## 6. Background Queue & Worker Architecture (BullMQ + Redis)

- **Deterministic Job IDs**:
  - Discovery: `discover:${searchJobId}`
  - Lead Verification: `verify:${leadId}:${timestampMinute}`
  - Lead Qualification: `qualify:${leadId}`
  - Google Sheets Export: `export:${exportHistoryId}`
- **Job Stage Lifecycle**: `QUEUED` -> `DISCOVERING` -> `VERIFYING` -> `EXTRACTING` -> `QUALIFYING` -> `DONE`. (Failure is tracked via `status = FAILED`, keeping stages clean).
- **Partial & Resumable Discovery**: When `ProviderQuota` shows a provider exhausted, the discovery processor skips that provider gracefully, continues with remaining providers, and marks the `SearchJob` as `PARTIAL`. The same job can be retried/resumed the next day after daily counters reset; deduplication keeps re-runs idempotent.
- **Asynchronous Qualification**: Once BullMQ is active in Phase 6, `POST /api/v1/leads/:id/qualify` enqueues a qualification job and returns `202 Accepted` with `{ jobId, status: 'QUEUED' }`.
- **Qualification Retry Policy**: If all AI providers fail (quota, 5xx, timeout, schema invalid), the lead's `qualificationStatus` stays/becomes `PENDING` and the qualification job fails with a retryable error so BullMQ retries with exponential backoff. If the deterministic pre-filter rejects the lead, `qualificationStatus` becomes `FAILED` and the job completes without AI calls.
- **Browser Worker Isolation**: Playwright browser inspection runs in a dedicated `browser-inspect-queue` with low concurrency (1-2), disabled by default (`ENABLE_BROWSER_INSPECTION=false`), keeping the standard worker image lean (<200MB vs. ~1GB with Chromium).

---

## 7. Complete REST API Endpoints Specification

- **Auth & Users**:
  - `POST /api/v1/auth/login` (Rate limited: 5 req / 15 min / IP; issues httpOnly, SameSite=lax cookie; `secure` when `NODE_ENV=production`).
  - `POST /api/v1/auth/logout`
  - `GET /api/v1/auth/me`
  - `GET /api/v1/users` (ADMIN only)
  - `POST /api/v1/users` (ADMIN only; public registration disabled)
- **CSRF Protection**: Next.js App Router proxies all `/api/*` requests to Express (`http://localhost:${API_PORT || 5000}/api/*`) ensuring same-origin. Express middleware validates `Origin` / `Referer` headers against allowed origins on all state-mutating requests (`POST`, `PATCH`, `PUT`, `DELETE`) and requires `application/json` Content-Type.
- **Discovery**:
  - `POST /api/v1/discovery/search` (MEMBER & ADMIN)
  - `GET /api/v1/discovery/jobs` (Paginated list, includes `PARTIAL` status)
  - `GET /api/v1/discovery/jobs/:id` (Stage, progress 0-100%, runs, partial marker)
  - `POST /api/v1/discovery/jobs/:id/retry` (MEMBER & ADMIN; retries `FAILED` and resumes `PARTIAL` jobs next day)
- **Leads**:
  - `GET /api/v1/leads` (Filter by score, category, city, website status + includeUnknown, qualificationStatus, search)
  - `GET /api/v1/leads/:id` (includes `qualificationStatus` and AI `providerName`/`modelName`)
  - `PATCH /api/v1/leads/:id` (MEMBER & ADMIN)
  - `PATCH /api/v1/leads/bulk` (MEMBER & ADMIN)
  - `POST /api/v1/leads/:id/qualify` (MEMBER & ADMIN - synchronous in Phase 1-5, async 202 in Phase 6+)
  - `GET /api/v1/leads/:id/notes`, `POST /api/v1/leads/:id/notes` (MEMBER & ADMIN)
  - `GET /api/v1/leads/:id/activity` (MEMBER & ADMIN)
- **Exports & Analytics**:
  - `POST /api/v1/leads/export/sheets` (MEMBER & ADMIN)
  - `GET /api/v1/leads/export/csv` (MEMBER & ADMIN)
  - `GET /api/v1/analytics/overview` (MEMBER & ADMIN, cached with 60s TTL)
- **Settings**:
  - `GET /api/v1/settings/status`
  - `GET /api/v1/settings/app`
  - `PUT /api/v1/settings/app` (ADMIN only)
  - `POST /api/v1/settings/sheets/test` (ADMIN & MEMBER - verifies spreadsheet connectivity)

---

## 8. Third-Party Terms & Compliance

1. **Google Maps Platform / Places**:
   - Prototype uses a Google Maps **Demo Key** (`GOOGLE_PLACES_API_KEY`) only; it is subject to Google's demo-key terms and per-API daily limits. Limits can change and are never hardcoded — operators set daily caps through `PLACES_DAILY_LIMIT`.
   - Production requires a standard Google Maps Platform key and a terms review before go-live.
   - Google Places runs in **verify mode** only (name + area lookup for leads found by other sources) and requests minimal fields (`places.id`, `places.websiteUri`).
   - **Retention**: Place ID is retained permanently in `LeadSource.externalId`. All other Places fields are short-lived cache entries governed by `LeadSource.refreshAfter` (refreshed/purged after expiry) and are never treated as long-term lead database fields (no persistent Places name/phone/address). UI displays Google attribution where Place data is shown.
2. **OpenStreetMap (ODbL)**:
   - OSM data may be stored with attribution **"© OpenStreetMap contributors"**, shown in the README and dashboard UI footer (Task 3.16 and Task 8.6).
   - `OsmOverpassProvider` respects the Overpass usage policy: queries only small named areas, one request at a time with delay, timeout, and bounded retry/backoff; respects `OSM_DAILY_LIMIT`.
3. **Brave Search API Terms**:
   - Brave Search finds Facebook page URLs and website candidates. Its response is transient and never cached or persisted raw (Task 3.6 storage-terms audit remains mandatory; documented in `docs/compliance/search-storage-policy.md`).
4. **AI Provider Privacy**:
   - All AI providers (Gemini, Grok, generic OpenAI-compatible) receive only public business evidence: business name, category, public snippets, and source URLs. User data, internal notes, activity history, and other internal metadata are never sent.
   - No provider data-sharing, training, or feedback program is enabled.
   - Provider/model used for each qualification is recorded in `AiQualification.providerName` / `modelName`. The README documents these privacy guarantees.
5. **Data Protection Note**: Internal tool for manual sales development; unsolicited mass messaging is prohibited.

---

## 9. Phase-by-Phase Roadmap

```
Phase 1: Setup, Docker, PostgreSQL, Prisma (packages/db), Core Services & APIs
Phase 2: Frontend Dashboard Layout & Lead Management UI (Next.js + shadcn)
Phase 3: Discovery Providers & Ingestion Engine (packages/core) — OSM Overpass, Google Places verify mode, Brave, DiscoveryOrchestrator, ProviderQuota, compliance docs, OSM attribution footer
Phase 4: Facebook Discovery, Optional Meta Graph & Safe Website Verification (packages/core)
Phase 5: Contact Extraction & AI Qualification Engine (packages/core) — pre-filter, AI provider fallback chain (Gemini, Grok, OpenAI-compatible), provider/model audit UI
Phase 6: BullMQ Background Queue & Worker Daemon (Deterministic Job IDs, partial discovery resume & retry, 202 Qualification)
Phase 7: Google Sheets API Integration & CSV Exporter (Export Endpoints & Bulk Actions)
Phase 8: End-to-End Testing, Security Hardening, Redis Caching & Deployment Assets (README attribution, compliance, provider privacy)
```

---

## 10. Environment Variables Reference

All listed variables are defined in `.env.example` (Task 1.2). Model names, API keys, base URLs, and quota limits come from env only; no model names or Google demo-key limits are hardcoded.

| Variable                       | Purpose / Notes                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                     | `development` / `production` / `test`. Controls secure cookies and seed guard.                                                                                        |
| `API_PORT`                     | Express API port (default `5000`).                                                                                                                                    |
| `DATABASE_URL`                 | PostgreSQL 16 connection string.                                                                                                                                      |
| `REDIS_URL`                    | Redis 7 connection string (BullMQ, cache, `ProviderQuota`).                                                                                                           |
| `JWT_SECRET`                   | Shared HS256 JWT signing secret (API + Web).                                                                                                                          |
| `SEED_ADMIN_EMAIL`             | Initial admin email for seed.                                                                                                                                         |
| `SEED_ADMIN_PASSWORD`          | Initial admin password; default triggers production seed abort.                                                                                                       |
| `USE_MOCK_PROVIDERS`           | `true` uses mock discovery, search, and AI providers (mock data covers OSM-style and Places-style results).                                                           |
| `ENABLE_BROWSER_INSPECTION`    | Enables optional Playwright browser worker queue (default `false`).                                                                                                   |
| `AI_PROVIDER_ORDER`            | Comma-separated AI provider order, e.g. `gemini,grok`; may include `openai_compat` or the configured `OPENAI_COMPAT_NAME`. Providers without keys/config are skipped. |
| `GEMINI_API_KEY`               | Gemini API key; missing key skips Gemini.                                                                                                                             |
| `GEMINI_MODEL`                 | Gemini model name from env (no default/hardcoded value).                                                                                                              |
| `XAI_API_KEY`                  | xAI API key for Grok; missing key skips Grok.                                                                                                                         |
| `XAI_MODEL`                    | xAI/Grok model name from env (no default).                                                                                                                            |
| `XAI_BASE_URL`                 | xAI OpenAI-compatible base URL from env (e.g. `https://api.x.ai/v1`).                                                                                                 |
| `OPENAI_COMPAT_NAME`           | Provider id registered in `AI_PROVIDER_ORDER` for the generic OpenAI-compatible provider.                                                                             |
| `OPENAI_COMPAT_BASE_URL`       | Base URL for the generic OpenAI-compatible provider.                                                                                                                  |
| `OPENAI_COMPAT_API_KEY`        | API key for the generic OpenAI-compatible provider.                                                                                                                   |
| `OPENAI_COMPAT_MODEL`          | Model name for the generic OpenAI-compatible provider.                                                                                                                |
| `AI_PROVIDER_COOLDOWN_SECONDS` | Per-provider cooldown after a quota error (default `3600` = 1 hour).                                                                                                  |
| `AI_CALL_DELAY_MS`             | Delay between outbound AI calls (default `1000`).                                                                                                                     |
| `GOOGLE_PLACES_API_KEY`        | Google Maps Demo Key for prototype (demo-key terms + per-API daily limits); production requires a standard key and terms review.                                      |
| `BRAVE_SEARCH_API_KEY`         | Brave Search API key (web search for Facebook URLs and website candidates).                                                                                           |
| `OSM_OVERPASS_URL`             | Overpass API endpoint for `OsmOverpassProvider` (optional; public endpoint by default).                                                                               |
| `PLACES_DAILY_LIMIT`           | Daily `ProviderQuota` cap for Google Places requests (set per current Google key limits; never hardcoded).                                                            |
| `BRAVE_DAILY_LIMIT`            | Daily `ProviderQuota` cap for Brave Search requests.                                                                                                                  |
| `OSM_DAILY_LIMIT`              | Daily `ProviderQuota` cap for Overpass requests.                                                                                                                      |
| `GEMINI_DAILY_LIMIT`           | Optional daily `ProviderQuota` cap for Gemini calls (empty = no local cap; provider-side quota errors still trigger cooldown).                                        |
| `GROK_DAILY_LIMIT`             | Optional daily `ProviderQuota` cap for Grok calls (empty = no local cap).                                                                                             |

> **Team access**: `MEMBER` and `ADMIN` permissions remain unchanged. **Commit rule**: no `feat:`, `fix:`, `chore:`, `refactor:`, or `test:` prefixes.
