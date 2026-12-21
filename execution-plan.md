# DokanMela Lead Finder — Granular Task Execution Plan (Root Structure)

> **System**: DokanMela Lead Finder  
> **Target Monorepo Path**: `D:\AI Projects\AI Lead Generation Platform\` (Root Workspace)  
> **Development Paradigm**: Strict task-by-task execution. Each task has a single responsibility, independent verification criteria, and a clean Git commit message (without prefixes like `feat:`, `fix:`, or `chore:`).

---

## Architectural Separation & Package Boundary Rules

All code and packages reside directly within the root workspace:

```
.
├── apps/
│   ├── api/          # Express REST API (routes, controllers, auth middleware HS256)
│   ├── web/          # Next.js 15 App Router Dashboard (English UI, Noto Sans Bengali fallback)
│   └── worker/       # BullMQ background processors daemon
├── packages/
│   ├── db/           # Prisma schema (15 models), migrations, and generated @dokanmela/db client
│   ├── core/         # Shared business logic, domain services, CacheService, provider interfaces & factories
│   ├── shared/       # Shared types, enums, constants, and Zod validation schemas
│   └── config/       # Shared ESLint, Prettier, and TypeScript configurations
├── docs/
│   └── compliance/   # Third-party compliance, search result storage, and attribution policies
├── docker-compose.yml
├── .env.example
├── .gitignore
├── .nvmrc
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── turbo.json
└── tsconfig.base.json
```

1. **`packages/db`**: Owns `prisma/schema.prisma` (15 models including `AppSetting`), migrations, and seeds. Exports typed client singleton. Both `apps/api` and `apps/worker` import from `@dokanmela/db`. Seed script strictly aborts if `NODE_ENV=production` and default admin password is used.
2. **`packages/core`**: Owns all domain business logic (`DedupService`, `WebsiteCheckerService`, `SafeHttpService`, `SsrfGuard`, `ContactExtractor`, `ScoringService`, `AiQualificationService`, `DiscoveryIngestionService`, `CacheService`, provider interfaces, and generalized provider factories). Both `apps/api` and `apps/worker` import from `@dokanmela/core`. **Apps never import from each other.**
3. **`packages/shared`**: Lightweight zero-dependency package for enums, Zod schemas, constants (`PARKED_DOMAIN_KEYWORDS`, BD phone regexes). Includes its own Vitest config for unit testing normalizers and schemas.
4. **Roles & Permissions**:
   - `MEMBER`: Can qualify leads, retry search jobs, change lead status (single and bulk), add notes, view activity, test Sheets connection, and trigger exports.
   - `ADMIN`: All member actions PLUS user management (`/api/v1/users`) and system settings mutations (`/api/v1/settings/app`).
5. **Commit Message Format**:
   - **Do NOT use prefixes** such as `feat:`, `fix:`, `chore:`, `refactor:`, or `test:`.
   - Use simple, descriptive imperative sentences explaining the exact changes made.

---

## Phase 1: Monorepo Setup, Docker, PostgreSQL, Prisma (packages/db), Core Services & APIs

### Task 1.1: Initialize Monorepo and Workspace Configuration

- **Target Files**:
  - `package.json`
  - `pnpm-workspace.yaml`
  - `turbo.json`
  - `tsconfig.base.json`
  - `.nvmrc`
  - `.gitignore`
- **Responsibility**: Scaffold the root pnpm workspace and Turborepo pipeline configuration with pinned Node 22 (`.nvmrc` and `"engines": { "node": ">=22.0.0" }`), configuring pipeline scripts for `build`, `test`, `lint`, and `typecheck`.
- **Verification**: Run `pnpm install` and verify root workspace resolves packages.
- **Git Commit**: `Initialize pnpm workspace and Turborepo configuration for monorepo`

### Task 1.2: Configure Docker Compose and Comprehensive Environment Template

- **Target Files**:
  - `docker-compose.yml`
  - `.env.example`
- **Responsibility**: Create Docker Compose file specifying PostgreSQL 16 on port 5432 and Redis 7 on port 6379 with persistent named volumes and container health checks. Create `.env.example` defining all required system variables:
  `NODE_ENV=development`, `API_PORT=5000`, `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/dokanmela?schema=public`, `REDIS_URL=redis://localhost:6379`, `JWT_SECRET=default-jwt-secret-key-replace-in-production`, `SEED_ADMIN_EMAIL=admin@dokanmela.local`, `SEED_ADMIN_PASSWORD=change-me-in-production`, `USE_MOCK_PROVIDERS=true`, `ENABLE_BROWSER_INSPECTION=false`, `GOOGLE_PLACES_API_KEY=`, `BRAVE_SEARCH_API_KEY=`, `OSM_OVERPASS_URL=`, `PLACES_DAILY_LIMIT=`, `BRAVE_DAILY_LIMIT=`, `OSM_DAILY_LIMIT=`, `GEMINI_DAILY_LIMIT=`, `GROK_DAILY_LIMIT=`, `AI_PROVIDER_ORDER=gemini,grok`, `GEMINI_API_KEY=`, `GEMINI_MODEL=`, `XAI_API_KEY=`, `XAI_MODEL=`, `XAI_BASE_URL=https://api.x.ai/v1`, `OPENAI_COMPAT_NAME=`, `OPENAI_COMPAT_BASE_URL=`, `OPENAI_COMPAT_API_KEY=`, `OPENAI_COMPAT_MODEL=`, `AI_PROVIDER_COOLDOWN_SECONDS=3600`, `AI_CALL_DELAY_MS=1000`. Keep `GEMINI_MODEL`, `XAI_MODEL`, and `OPENAI_COMPAT_MODEL` empty (no hardcoded model names). Add a comment that `GOOGLE_PLACES_API_KEY` uses a Maps Demo Key for prototype only (subject to Google demo-key terms and per-API daily limits); production requires a standard key and terms review, and Google's demo limits are never hardcoded. Note that `JWT_SECRET` is shared between API and Web using `HS256`.
- **Verification**: Run `docker compose config` to validate compose syntax and confirm `.env.example` lists every env variable referenced by the discovery, quota, and AI fallback chain tasks.
- **Git Commit**: `Add Docker Compose configuration and complete environment template`

### Task 1.3: Create Shared Domain Types, Enums, Constants, and Vitest Config

- **Target Files**:
  - `packages/shared/package.json`
  - `packages/shared/tsconfig.json`
  - `packages/shared/vitest.config.ts`
  - `packages/shared/src/types/enums.ts`
  - `packages/shared/src/types/models.ts`
  - `packages/shared/src/constants/parked-domains.ts`
  - `packages/shared/src/constants/phone.ts`
  - `packages/shared/src/index.ts`
- **Responsibility**: Define core TypeScript enums (`Role`, `LeadStatus`, `WebsiteStatus`, `VerificationStatus`, `ContactType`, `JobType`, `JobStatus`, `JobStage`) and domain model interfaces in `packages/shared`. Define `PARKED_DOMAIN_KEYWORDS` constant list. Add `vitest.config.ts` to `packages/shared` so upcoming normalizer and schema tests execute cleanly.
- **Verification**: Run `pnpm --filter @dokanmela/shared build` and ensure types compile without error.
- **Git Commit**: `Define core domain enums and parked domain constants in shared package`

### Task 1.4: Implement Bangladesh Phone Normalization Utility

- **Target Files**:
  - `packages/shared/src/utils/phone.ts`
  - `packages/shared/src/utils/phone.test.ts`
- **Responsibility**: Implement a phone normalization utility that parses Bangladeshi phone numbers (handling local prefixes `01...`, `8801...`, `+8801...`, spaces, and hyphens) and formats them into strict E.164 (`+8801XXXXXXXXX`). Invalid numbers return `null`.
- **Verification**: Run `pnpm --filter @dokanmela/shared test` to verify unit tests for valid and invalid BD phone inputs using Vitest.
- **Git Commit**: `Implement Bangladeshi phone validation and E.164 normalization utility`

### Task 1.5: Implement Unicode NFC Bangla String Normalizer

- **Target Files**:
  - `packages/shared/src/utils/string.ts`
  - `packages/shared/src/utils/string.test.ts`
- **Responsibility**: Implement string normalization applying Unicode NFC normalization, lowercasing, whitespace trimming, and punctuation stripping via Unicode property escapes `[\p{P}\p{S}]`, retaining alphanumeric characters across both English and Bengali scripts.
- **Verification**: Run unit tests on Bangla merchant names with varying punctuation and diacritics via Vitest.
- **Git Commit**: `Add Unicode NFC string normalizer supporting English and Bengali scripts`

### Task 1.6: Define Shared Zod Validation Schemas

- **Target Files**:
  - `packages/shared/src/schemas/auth.ts`
  - `packages/shared/src/schemas/discovery.ts`
  - `packages/shared/src/schemas/leads.ts`
  - `packages/shared/src/schemas/settings.ts`
  - `packages/shared/src/schemas/index.ts`
- **Responsibility**: Create reusable Zod validation schemas for login requests, user creation, search job filters, lead pagination, lead status updates (including bulk status update schema), notes, and application settings.
- **Verification**: Test Zod schemas with valid and malformed payload objects in shared package tests.
- **Git Commit**: `Add reusable Zod validation schemas for API requests and lead models`

### Task 1.7: Configure Shared Tooling Configs (ESLint, Prettier, TypeScript)

- **Target Files**:
  - `packages/config/package.json`
  - `packages/config/eslint-preset.js`
  - `packages/config/prettier-preset.js`
- **Responsibility**: Build shared configuration package for ESLint, Prettier, and TypeScript base settings for consistent code quality across apps.
- **Verification**: Run `pnpm lint` across the monorepo.
- **Git Commit**: `Setup shared ESLint and Prettier configurations across packages`

### Task 1.8: Create Database Package (packages/db) with 15 Prisma Models

- **Target Files**:
  - `packages/db/package.json`
  - `packages/db/tsconfig.json`
  - `packages/db/prisma/schema.prisma`
  - `packages/db/src/index.ts`
- **Responsibility**: Create `@dokanmela/db` containing the complete Prisma schema with 15 models (model count stays exactly 15; field/enum adjustments only):
  `User`, `SearchJob`, `JobRun`, `SearchJobLead`, `Lead`, `LeadContact`, `LeadSource`, `LeadScore`, `AiQualification`, `LeadNote`, `ActivityLog`, `ExportHistory`, `ExportLeadItem`, `SearchKeyword`, and `AppSetting` (`key` String @id, `value` Json, `updatedById` String?, `updatedAt` DateTime @updatedAt). Export typed client singleton (`prisma`).
  Include the discovery/AI schema updates: `QualificationStatus` enum (`PENDING`, `QUALIFIED`, `FAILED`) on `Lead.qualificationStatus` (`@default(PENDING)`), `Lead.latitude` (`Float?`), `Lead.longitude` (`Float?`), `Lead.osmId` (`String? @unique`), and `@@index([qualificationStatus])`; `JobStatus.PARTIAL` for quota-exhausted resumable jobs; document `LeadSource.provider` values as `OSM`, `GOOGLE_PLACES`, `BRAVE_SEARCH`, `META_API`, `DIRECT_PROBE`; add `AiQualification.providerName` (`String?`) and `AiQualification.modelName` (`String?`).
- **Verification**: Run `pnpm --filter @dokanmela/db prisma validate` to confirm schema validity.
- **Git Commit**: `Create database package with 15 Prisma models and client export`

### Task 1.9: Implement Database Seed Script with Production Password Guard

- **Target Files**:
  - `packages/db/prisma/seed.ts`
- **Responsibility**: Write a database seed script that reads `SEED_ADMIN_EMAIL` (default: `admin@dokanmela.local`) and `SEED_ADMIN_PASSWORD` (default: `change-me-in-production`). **Critical Guard**: If `NODE_ENV=production` and `SEED_ADMIN_PASSWORD === 'change-me-in-production'`, throw an error and abort the seed. Seeds initial `AppSetting` defaults (AI language `bn`, default Sheets config) and 5 realistic Bangladeshi merchant leads with authentic Bangla names and contacts.
- **Verification**: Run seed in development mode, assert admin and leads are created; test that production mode with default password aborts.
- **Git Commit**: `Implement database seed script with production guard and default leads`

### Task 1.10: Scaffold Express API Server Structure

- **Target Files**:
  - `apps/api/package.json`
  - `apps/api/tsconfig.json`
  - `apps/api/src/config/env.ts`
  - `apps/api/src/middleware/errorHandler.ts`
  - `apps/api/src/server.ts`
- **Responsibility**: Initialize `apps/api` with Express, TypeScript, Helmet security headers, CORS configuration, centralized error handling middleware, and Zod environment variable validation (`API_PORT=5000`, `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV`).
- **Verification**: Start API server with `pnpm --filter @dokanmela/api dev` and verify `GET /health` returns 200 OK on port 5000.
- **Git Commit**: `Scaffold Express API server with configuration and error handling`

### Task 1.11: Implement JWT Cookie Authentication Middleware (HS256)

- **Target Files**:
  - `apps/api/src/services/auth.service.ts`
  - `apps/api/src/middleware/auth.ts`
  - `apps/api/src/controllers/auth.controller.ts`
  - `apps/api/src/routes/auth.routes.ts`
- **Responsibility**: Implement JWT authentication using algorithm `HS256`. `POST /api/v1/auth/login` verifies bcrypt password and issues an `httpOnly`, `SameSite=lax` cookie (`secure` only when `NODE_ENV=production`). `POST /api/v1/auth/logout` clears the cookie. `GET /api/v1/auth/me` returns the authenticated user session.
- **Verification**: Verify login sets `Set-Cookie` header and protected route rejects unauthorized requests.
- **Git Commit**: `Implement JWT cookie authentication service and route handlers`

### Task 1.12: Implement CSRF and Origin Verification Middleware

- **Target Files**:
  - `apps/api/src/middleware/csrf.ts`
- **Responsibility**: Implement CSRF mitigation middleware on all state-mutating requests (`POST`, `PATCH`, `PUT`, `DELETE`). Check that `Origin` / `Referer` headers match allowed hostnames and enforce `application/json` Content-Type to block cross-site form post submissions.
- **Verification**: Write unit tests verifying cross-origin form submissions are rejected with 403 Forbidden.
- **Git Commit**: `Add CSRF protection and origin validation middleware for API requests`

### Task 1.13: Implement IP-Based Rate Limiting on Login Route

- **Target Files**:
  - `apps/api/src/middleware/rateLimiter.ts`
- **Responsibility**: Implement rate limiting on `/api/v1/auth/login` using `express-rate-limit` (max 5 failed login attempts per 15 minutes per IP) with clear JSON error response on violation. (Note: In-memory store for MVP; Phase 8 switches to Redis store for multi-instance support).
- **Verification**: Test 6 rapid requests and confirm 429 Too Many Requests status code on the 6th call.
- **Git Commit**: `Implement IP-based rate limiting on authentication login endpoint`

### Task 1.14: Implement Admin-Only User Management Endpoints

- **Target Files**:
  - `apps/api/src/controllers/user.controller.ts`
  - `apps/api/src/routes/user.routes.ts`
- **Responsibility**: Implement `POST /api/v1/users` (create user) and `GET /api/v1/users` (list users) protected by `requireAdmin` role guard. Public registration remains completely disabled.
- **Verification**: Verify a `MEMBER` user receives 403 Forbidden when creating a user, while an `ADMIN` succeeds.
- **Git Commit**: `Add administrator user management endpoints with role-based access control`

### Task 1.15: Create Core Package (packages/core) with Vitest and DedupService

- **Target Files**:
  - `packages/core/package.json`
  - `packages/core/tsconfig.json`
  - `packages/core/vitest.config.ts`
  - `packages/core/src/services/dedup.service.ts`
  - `packages/core/test/dedup.service.test.ts`
  - `packages/core/src/index.ts`
- **Responsibility**: Initialize `@dokanmela/core` and configure Vitest with a mocked Prisma client runner. Implement `DedupService` implementing the matching priority cascade (Place ID > Facebook URL > domain > phone > fuzzy name + city). Wrap database operations to catch Prisma `P2002` unique constraint collisions and cleanly merge/associate instead of throwing.
- **Verification**: Run unit tests in `packages/core` with mocked Prisma client simulating duplicate inserts and verifying duplicate resolution.
- **Git Commit**: `Create core package with Vitest configuration and deduplication service`

### Task 1.16: Configure Vitest Test Runner and Test Database Setup in apps/api

- **Target Files**:
  - `apps/api/vitest.config.ts`
  - `apps/api/test/setup.ts`
- **Responsibility**: Setup Vitest and Supertest testing harness in `apps/api` with test environment isolation pointing to separate test database `dokanmela_test` and executing `prisma migrate deploy` during setup. (Database-backed tests live in `apps/api`).
- **Verification**: Run `pnpm --filter @dokanmela/api test` and verify test suite executes against test DB.
- **Git Commit**: `Configure Vitest testing environment and test database runner for API`

### Task 1.17: Write Integration Tests for Auth and User Management

- **Target Files**:
  - `apps/api/test/auth.test.ts`
  - `apps/api/test/users.test.ts`
- **Responsibility**: Write automated integration tests covering admin login, cookie emission, invalid password rejections, rate limiting, and admin-only user creation.
- **Verification**: Run `pnpm test` and confirm all auth and user tests pass.
- **Git Commit**: `Add integration tests for authentication flow and user administration`

### Task 1.18: Implement Leads List and Detail API Endpoints

- **Target Files**:
  - `apps/api/src/controllers/lead.controller.ts`
  - `apps/api/src/routes/lead.routes.ts`
- **Responsibility**: Implement `GET /api/v1/leads` (supports pagination, sort by score, category filter, city filter, website status filter including `includeUnknown=true`, search term) and `GET /api/v1/leads/:id` (returns complete lead profile, contacts, sources, AI summary, and score breakdown).
- **Verification**: Test endpoints with seeded test leads and verify structured JSON responses.
- **Git Commit**: `Implement leads listing and detailed lead profile API endpoints`

### Task 1.19: Implement Single and Bulk Lead Status Update Endpoints

- **Target Files**:
  - `apps/api/src/controllers/lead-update.controller.ts`
  - `apps/api/src/routes/lead.routes.ts`
- **Responsibility**: Implement `PATCH /api/v1/leads/:id` (update single lead status: `REVIEWED`, `CONTACTED`, `INTERESTED`, etc.) and `PATCH /api/v1/leads/bulk` (bulk update statuses for array of lead IDs). Accessible by both `MEMBER` and `ADMIN`.
- **Verification**: Send single and bulk patch requests and verify updated records in database.
- **Git Commit**: `Implement single and bulk lead status update API endpoints`

### Task 1.20: Implement Lead Notes and Activity History API Endpoints

- **Target Files**:
  - `apps/api/src/controllers/lead-notes.controller.ts`
  - `apps/api/src/controllers/lead-activity.controller.ts`
  - `apps/api/src/routes/lead.routes.ts`
- **Responsibility**: Implement `GET /api/v1/leads/:id/notes`, `POST /api/v1/leads/:id/notes` (creates `LeadNote`), and `GET /api/v1/leads/:id/activity` (returns chronological `ActivityLog` trail for the lead). Accessible by `MEMBER` and `ADMIN`.
- **Verification**: Add a note via POST and verify it appears in subsequent GET call.
- **Git Commit**: `Implement lead notes and activity history audit API endpoints`

### Task 1.21: Implement Analytics Overview API Endpoint

- **Target Files**:
  - `apps/api/src/controllers/analytics.controller.ts`
  - `apps/api/src/routes/analytics.routes.ts`
- **Responsibility**: Implement `GET /api/v1/analytics/overview` aggregating counts: total leads discovered, businesses without discovered websites (`NO_WEBSITE_FOUND`), verified phone numbers, high-potential leads (score >= 75), score distribution histogram buckets, and category breakdown.
- **Verification**: Call endpoint and verify calculations against seeded test database records.
- **Git Commit**: `Implement analytics overview endpoint with KPI metrics and score distributions`

### Task 1.22: Implement Settings Status, App Config, and Sheets Test API Endpoints

- **Target Files**:
  - `apps/api/src/controllers/settings.controller.ts`
  - `apps/api/src/routes/settings.routes.ts`
- **Responsibility**: Implement `GET /api/v1/settings/status` (checks status of external providers, Redis, DB), `GET /api/v1/settings/app` (reads AI outreach language and Sheets config from `AppSetting`), `PUT /api/v1/settings/app` (ADMIN only: updates AI outreach language `bn`/`en` and default Google Sheets ID), and `POST /api/v1/settings/sheets/test` (tests connection to configured Google Spreadsheet).
- **Verification**: Verify `MEMBER` can read settings and test connection but cannot update settings; `ADMIN` can update settings.
- **Git Commit**: `Implement settings status and application configuration API endpoints`

---

## Phase 2: Frontend Dashboard Layout & Lead Management UI (Next.js + shadcn/ui)

### Task 2.1: Initialize Next.js 15 App Router Frontend

- **Target Files**:
  - `apps/web/package.json`
  - `apps/web/tsconfig.json`
  - `apps/web/next.config.ts`
  - `apps/web/tailwind.config.ts`
  - `apps/web/src/app/globals.css`
- **Responsibility**: Scaffold `apps/web` with Next.js 15 App Router, TypeScript, and Tailwind CSS. Configure Noto Sans Bengali as fallback font and Inter/Geist as primary sans font.
- **Verification**: Run `pnpm --filter @dokanmela/web dev` and confirm homepage renders.
- **Git Commit**: `Initialize Next.js application with Tailwind CSS and font configurations`

### Task 2.2: Setup shadcn/ui Component Library and Theme Tokens

- **Target Files**:
  - `apps/web/components.json`
  - `apps/web/src/components/ui/button.tsx`
  - `apps/web/src/components/ui/input.tsx`
  - `apps/web/src/components/ui/badge.tsx`
  - `apps/web/src/components/ui/card.tsx`
  - `apps/web/src/components/ui/table.tsx`
  - `apps/web/src/lib/utils.ts`
- **Responsibility**: Install and configure shadcn/ui theme tokens (clean white canvas, slate borders, dark navy accents) and add fundamental primitives (`Button`, `Input`, `Badge`, `Card`, `Table`).
- **Verification**: Render buttons and badges on a test page to verify styling.
- **Git Commit**: `Configure shadcn UI component library and styling theme tokens`

### Task 2.3: Configure Next.js API Proxy Rewrites Using API_PORT

- **Target Files**:
  - `apps/web/next.config.ts`
- **Responsibility**: Add URL rewrites in `next.config.ts` mapping `/api/:path*` to `http://localhost:${process.env.API_PORT || 5000}/api/:path*`, ensuring seamless cookie forwarding without cross-origin complications.
- **Verification**: Trigger a request to `/api/v1/auth/me` from Next.js and confirm proxy forwards to backend on port 5000.
- **Git Commit**: `Configure Next.js API proxy rewrites for same-origin session cookies`

### Task 2.4: Implement Client API Fetcher and TanStack Query Provider

- **Target Files**:
  - `apps/web/src/lib/api-client.ts`
  - `apps/web/src/providers/query-provider.tsx`
- **Responsibility**: Setup TanStack Query v5 provider with client-side cache settings and create a type-safe `apiClient` fetch wrapper that handles JSON errors and unauthorized redirects.
- **Verification**: Verify QueryProvider wraps root layout and handles query caching.
- **Git Commit**: `Implement type-safe API client and TanStack Query provider`

### Task 2.5: Implement Client Authentication State and Edge Route Guard with jose (HS256)

- **Target Files**:
  - `apps/web/src/middleware.ts`
  - `apps/web/src/hooks/use-auth.ts`
- **Responsibility**: Implement Next.js edge middleware using `jose` library to verify the JWT signature (`HS256`) using `process.env.JWT_SECRET` from session cookies to protect dashboard routes (`/discovery`, `/leads`, `/settings`, `/users`, `/jobs`). Create `useAuth` hook for reading current user state and triggering logout.
- **Verification**: Verify that tampered or expired tokens are rejected on edge and redirect to `/login`.
- **Git Commit**: `Implement edge route protection middleware with JWT signature verification`

### Task 2.6: Build Login View

- **Target Files**:
  - `apps/web/src/app/(auth)/login/page.tsx`
  - `apps/web/src/components/auth/login-form.tsx`
- **Responsibility**: Build responsive login page using React Hook Form, Zod schema validation, shadcn/ui inputs, and toast notifications for error feedback.
- **Verification**: Successfully log in with seeded admin credentials and verify redirect to `/`.
- **Git Commit**: `Build dashboard login page with form validation and session feedback`

### Task 2.7: Build Dashboard Layout Shell with Dark Navy Sidebar

- **Target Files**:
  - `apps/web/src/app/(dashboard)/layout.tsx`
  - `apps/web/src/components/layout/sidebar.tsx`
  - `apps/web/src/components/layout/header.tsx`
  - `apps/web/src/components/layout/nav-links.tsx`
- **Responsibility**: Construct dashboard layout with collapsible dark navy sidebar (`#0F172A`), active navigation indicators, header breadcrumbs, and user dropdown menu.
- **Verification**: Navigate across sidebar links (`Overview`, `Find Leads`, `Leads`, `Search History`, `Settings`).
- **Git Commit**: `Build dashboard shell layout with dark navy sidebar and header navigation`

### Task 2.8: Build Analytics Overview Dashboard Page

- **Target Files**:
  - `apps/web/src/app/(dashboard)/page.tsx`
  - `apps/web/src/components/dashboard/metric-card.tsx`
  - `apps/web/src/components/dashboard/score-distribution-chart.tsx`
  - `apps/web/src/components/dashboard/category-donut-chart.tsx`
- **Responsibility**: Build overview page connected to `/api/v1/analytics/overview` displaying KPI cards (Total Leads, No Website Count, Verified Phones, High-Potential Leads) and Recharts score distribution bar charts and category breakdowns.
- **Verification**: Verify charts render data fetched from the API and adapt to screen resizing.
- **Git Commit**: `Build analytics overview page with KPI metrics and Recharts visualizations`

### Task 2.9: Build Interactive Leads Data Table

- **Target Files**:
  - `apps/web/src/app/(dashboard)/leads/page.tsx`
  - `apps/web/src/components/leads/leads-table.tsx`
  - `apps/web/src/components/leads/lead-filter-bar.tsx`
  - `apps/web/src/components/leads/lead-status-badge.tsx`
- **Responsibility**: Build paginated leads table connected to `/api/v1/leads` with multi-select checkboxes, sorting by lead score, text search, category filters, and website status filters (including `[ ] Include UNKNOWN` checkbox).
- **Verification**: Test sorting, filtering by score >= 75, and pagination controls with live API data.
- **Git Commit**: `Build interactive leads data table with filtering and score sorting`

### Task 2.10: Implement Bulk Action Toolbar and Bulk Status Update

- **Target Files**:
  - `apps/web/src/components/leads/bulk-action-bar.tsx`
  - `apps/web/src/lib/csv-export.ts`
- **Responsibility**: Implement floating action bar appearing on row selection with "Export Selected to CSV" and "Change Status" bulk dropdown connected to `PATCH /api/v1/leads/bulk`. (Task 7.6 will later wire the "Export to Google Sheets" button).
- **Verification**: Select multiple rows, update status to `REVIEWED`, and assert table updates reactively.
- **Git Commit**: `Add bulk selection action bar and bulk status update integration`

### Task 2.11: Build Lead Details Page with Profile and Score Breakdown

- **Target Files**:
  - `apps/web/src/app/(dashboard)/leads/[id]/page.tsx`
  - `apps/web/src/components/leads/contact-card.tsx`
  - `apps/web/src/components/leads/score-breakdown-card.tsx`
  - `apps/web/src/components/leads/ai-qualification-card.tsx`
- **Responsibility**: Build comprehensive lead details view connected to `GET /api/v1/leads/:id` showing verified contact cards (phone, email, Facebook with external link badge), score breakdown meter, and DokanMela AI pitch angles.
- **Verification**: Navigate to `/leads/[id]` and verify all contacts, sources, and score points display.
- **Git Commit**: `Build lead details view with contact cards and score breakdown meter`

### Task 2.12: Implement Lead Notes and Activity History Timeline Components

- **Target Files**:
  - `apps/web/src/components/leads/lead-notes-section.tsx`
  - `apps/web/src/components/leads/activity-timeline.tsx`
- **Responsibility**: Build notes component connected to `GET/POST /api/v1/leads/:id/notes`, and render the chronological audit trail from `GET /api/v1/leads/:id/activity`.
- **Verification**: Post a note on a lead and verify it immediately displays in the notes list.
- **Git Commit**: `Add lead notes management and activity audit trail components`

### Task 2.13: Build Find Leads Page with Real-Time Discovery Progress

- **Target Files**:
  - `apps/web/src/app/(dashboard)/discovery/page.tsx`
  - `apps/web/src/components/discovery/search-form.tsx`
  - `apps/web/src/components/discovery/job-progress-card.tsx`
- **Responsibility**: Build lead discovery launch page with category dropdown, location input, custom keywords, lead limit slider, and filters (`No website only`, `Require Facebook`, `Require phone`). Include real-time job progress bar displaying stage progression (`DISCOVERING` -> `VERIFYING` -> `EXTRACTING` -> `QUALIFYING` -> `DONE`).
- **Verification**: Verify form validation and progress tracking UI behavior.
- **Git Commit**: `Build lead discovery search page with real-time job progress tracking`

### Task 2.14: Build Search History Page with Job Retry Functionality

- **Target Files**:
  - `apps/web/src/app/(dashboard)/jobs/page.tsx`
  - `apps/web/src/components/jobs/jobs-table.tsx`
  - `apps/web/src/components/jobs/job-status-badge.tsx`
- **Responsibility**: Build search history page listing previous search jobs, status badges, found lead counts, elapsed duration, and a "Retry" button for failed jobs (accessible by both `MEMBER` and `ADMIN`).
- **Verification**: Render list of previous search jobs and verify retry button triggers job retry.
- **Git Commit**: `Build search history view with job status tracking and retry action`

### Task 2.15: Build User Management View for Administrators

- **Target Files**:
  - `apps/web/src/app/(dashboard)/users/page.tsx`
  - `apps/web/src/components/users/create-user-dialog.tsx`
  - `apps/web/src/components/users/user-table.tsx`
- **Responsibility**: Build user list table and user creation modal restricted to administrators (`ADMIN` role only).
- **Verification**: Verify non-admin users cannot access this page and admin can create new members.
- **Git Commit**: `Build user management interface with creation dialog for administrators`

### Task 2.16: Build Settings Page with API Status, Sheets Config Form, and AI Language

- **Target Files**:
  - `apps/web/src/app/(dashboard)/settings/page.tsx`
  - `apps/web/src/components/settings/api-health-pills.tsx`
  - `apps/web/src/components/settings/ai-settings-form.tsx`
  - `apps/web/src/components/settings/sheets-config-form.tsx`
- **Responsibility**: Build settings view displaying API status indicators, AI outreach language toggle (`bn` / `en`), and build the Google Sheets configuration form (Spreadsheet ID, Sheet Name, and Test Connection button wired to `GET/PUT /api/v1/settings/app` and `POST /api/v1/settings/sheets/test`).
- **Verification**: Toggle AI language preference, test Sheets connection, save, and verify settings persist via API.
- **Git Commit**: `Build settings view with API health status and application configuration forms`

### Task 2.17: Write Frontend Component and Render Tests

- **Target Files**:
  - `apps/web/src/components/leads/__tests__/leads-table.test.tsx`
  - `apps/web/src/components/auth/__tests__/login-form.test.tsx`
- **Responsibility**: Write React Testing Library tests verifying table sorting, login form validation, and filter interactions.
- **Verification**: Run `pnpm --filter @dokanmela/web test` and confirm all tests pass.
- **Git Commit**: `Add component and render tests for frontend tables and login forms`

---

## Phase 3: Discovery Providers & Ingestion Engine (packages/core)

### Task 3.1: Define Provider Interfaces in packages/core

- **Target Files**:
  - `packages/core/src/providers/discovery/discovery.interface.ts`
  - `packages/core/src/providers/search/search.interface.ts`
  - `packages/core/src/providers/ai/ai.interface.ts`
  - `packages/core/src/providers/sheets/sheets.interface.ts`
- **Responsibility**: Define clean TypeScript provider interfaces declaring contracts for business discovery, web search, AI qualification, and Google Sheets export.
- **Verification**: TypeScript compiles interface declarations in `packages/core` without error.
- **Git Commit**: `Define provider interfaces for discovery, search, AI, and sheets services`

### Task 3.2: Implement Generalized Provider Factory Pattern

- **Target Files**:
  - `packages/core/src/providers/provider.factory.ts`
- **Responsibility**: Implement a generalized provider factory returning real or mock provider instances based on `USE_MOCK_PROVIDERS` and the presence of API keys in environment, covering discovery (`OsmOverpassProvider`, Google Places verify mode, mock), search (`BraveSearchProvider`), AI (providers selected via `AI_PROVIDER_ORDER`: Gemini, Grok, generic OpenAI-compatible, mock), and sheets providers. Providers without a key or required model/base-URL config are skipped rather than throwing.
- **Verification**: Write unit tests asserting mock providers are returned when `USE_MOCK_PROVIDERS=true` and env-configured providers are skipped (not errored) when keys are missing.
- **Git Commit**: `Extend generalized provider factory for OSM and environment-configured AI providers`

### Task 3.3: Implement Mock Discovery Provider with Bangladeshi Datasets

- **Target Files**:
  - `packages/core/src/providers/discovery/mock-discovery.provider.ts`
  - `packages/core/src/providers/discovery/mock-data.ts`
- **Responsibility**: Create mock discovery provider that returns realistic Bangladeshi businesses across categories (Clothing, Cosmetics, Shoes) in Dhaka and Chattogram, including authentic BD phone numbers, Facebook URLs, and website candidates. Mock data must cover both **OSM-style** results (`provider=OSM`, `osmId`, OSM tag-mapped name/phone/website/facebook/lat/lon) and **Places-style** results (Google Place ID, `websiteUri` verify-mode outcome) so orchestrator, dedup, and verify-mode flows can be tested offline.
- **Verification**: Verify mock provider returns structured business items of both OSM-style and Places-style shapes with realistic Bangladeshi attributes.
- **Git Commit**: `Extend mock discovery provider with OSM-style and Google Places-style results`

### Task 3.4: Implement Google Places API (New) Verify-Mode Provider

- **Target Files**:
  - `packages/core/src/providers/discovery/google-places.provider.ts`
- **Responsibility**: Implement Google Places (New) client using `GOOGLE_PLACES_API_KEY` **in verify mode only**: for a lead from another source, search by business name + area (`https://places.googleapis.com/v1/places:searchText`) with strict field mask `places.id`, `places.websiteUri`, and read `websiteUri` only to decide whether an independent website exists. Prototype uses a Maps Demo Key (subject to Google demo-key terms and per-API daily limits; never hardcode limits); production needs a standard key and terms review. Return Place ID + website decision; do not persist Places name/phone/address.
- **Verification**: Unit test request payload formation (name + area query) and field-mask header assertion; verify verify-mode result only exposes Place ID and website decision, and check `ProviderQuota` before calling.
- **Git Commit**: `Implement Google Places verify-mode lookup with minimal field masks`

### Task 3.5: Implement Place Details and TTL Caching Metadata Tracking

- **Target Files**:
  - `packages/core/src/services/places-cache.service.ts`
- **Responsibility**: Implement caching metadata tracker that assigns `refreshAfter` (short-lived cache TTL, e.g. 30 days per policy) to any non-ID Google Places derived fields, and stores Place ID permanently in `LeadSource.externalId` (provider `GOOGLE_PLACES`). After `refreshAfter`, cached non-ID Places fields are treated as stale and refreshed/purged; Google name, phone, and address are never retained as long-term lead database fields.
- **Verification**: Test that Google Places leads/sources have valid `refreshAfter` timestamps and that non-ID cached fields are not exposed or persisted beyond TTL.
- **Git Commit**: `Add Google Places TTL caching metadata service for policy compliance`

### Task 3.6: Create docs/compliance and Audit Brave Search Storage Terms

- **Target Files**:
  - `docs/compliance/search-storage-policy.md`
  - `packages/core/src/providers/search/brave-query-builder.ts`
- **Responsibility**: Create `docs/compliance/` directory and document Brave Search API storage policy and compliance guidelines. Create targeted query builder producing structured search expressions (`site:facebook.com "{Category}" "{Location}" Bangladesh`) so Brave finds Facebook page URLs and website candidates. Keep the storage-terms audit mandatory: raw search results are transient and never cached in Redis/PostgreSQL until explicit compliance audit/agreement.
- **Verification**: Unit test query builder with various Bangladeshi city and category combinations.
- **Git Commit**: `Implement search query builder and document search API compliance policies`

### Task 3.7: Implement Brave Search Web Provider

- **Target Files**:
  - `packages/core/src/providers/search/brave-search.provider.ts`
- **Responsibility**: Implement `BraveSearchProvider` querying the Brave Search API endpoint with rate limiting, `ProviderQuota` checks, and error backoff, parsing Facebook page URLs and website candidates from snippets. Results stay in-memory for the run (only derived facts like Facebook URL/domain are persisted per the Task 3.6 policy).
- **Verification**: Test response parser extracting Facebook page URLs and candidate website domains from search results; verify quota exhaustion skips gracefully.
- **Git Commit**: `Implement Brave Search provider for finding Facebook pages and website candidates`

### Task 3.8: Implement Discovery Ingestion Service in packages/core

- **Target Files**:
  - `packages/core/src/services/discovery-ingestion.service.ts`
- **Responsibility**: Implement ingestion coordinator that runs discovered business items through the updated `DedupService` cascade, creating `SearchJobLead` relations and tagging `isNew: boolean`. Persist new source fields (`latitude`, `longitude`, `osmId`, `Lead.qualificationStatus=PENDING` default), `LeadSource` provider/externalId/refreshAfter, and OSM attribution metadata.
- **Verification**: Ingest identical business twice (including OSM-style and Places-style items) and assert only one `Lead` record exists with associated sources.
- **Git Commit**: `Connect deduplication service to discovery ingestion pipeline`

### Task 3.9: Extend Shared Domain Enums, Types, and Constants for OSM and Qualification Status

- **Target Files**:
  - `packages/shared/src/types/enums.ts`
  - `packages/shared/src/types/models.ts`
  - `packages/shared/src/constants/osm.ts`
  - `packages/shared/src/index.ts`
- **Responsibility**: Add `QualificationStatus` (`PENDING`, `QUALIFIED`, `FAILED`) and `JobStatus.PARTIAL` to shared enums; extend the Lead model interface with `latitude`, `longitude`, `osmId`, `qualificationStatus`; document `LeadSource.provider` values (`OSM`, `GOOGLE_PLACES`, `BRAVE_SEARCH`, `META_API`, `DIRECT_PROBE`); add OSM constants: supported shop tags (`shop=clothes|boutique|cosmetics|shoes|gift` etc.), tag-to-field mapping (`name`, `phone`/`contact:phone`, `website`/`contact:website`, `contact:facebook`, `lat`/`lon`), attribution text `© OpenStreetMap contributors`, and fuzzy-match distance threshold (~150 m).
- **Verification**: Run `pnpm --filter @dokanmela/shared build` and unit tests asserting the new enums, constants, and attribution text.
- **Git Commit**: `Add shared OSM constants and qualification status types`

### Task 3.10: Implement OsmOverpassProvider with Area-Scoped Queries

- **Target Files**:
  - `packages/core/src/providers/discovery/osm-overpass.provider.ts`
  - `packages/core/src/providers/discovery/osm-overpass.provider.test.ts`
- **Responsibility**: Implement `OsmOverpassProvider` (`DiscoveryProvider`) querying the Overpass API (`OSM_OVERPASS_URL`) for OSM shop tags (`shop=clothes|boutique|cosmetics|shoes|gift` etc.) by **small named areas** (e.g. Mirpur 1, Mirpur 10, Dhanmondi) — never all of Dhaka at once. Map tags `name`, `phone` / `contact:phone`, `website` / `contact:website`, `contact:facebook`, `lat` / `lon`; return `provider=OSM` with `osmId`. Enforce one request at a time, inter-request delay, request timeout, and bounded retry with exponential backoff; check `ProviderQuota` before each request and skip gracefully when exhausted.
- **Verification**: Mocked-fetch unit tests assert area-scoped query generation (no city-wide query), tag mapping, serial requests with delay, timeout/retry/backoff, and quota-exhausted skip.
- **Git Commit**: `Implement OpenStreetMap Overpass provider with area-scoped rate-limited queries`

### Task 3.11: Implement ProviderQuota Service with Redis and AppSetting Fallback

- **Target Files**:
  - `packages/core/src/services/provider-quota.service.ts`
  - `packages/core/src/services/provider-quota.service.test.ts`
- **Responsibility**: Implement daily counters per provider in Redis (day-bucketed keys) with fallback to `AppSetting` when Redis is unavailable. Read limits from env (`PLACES_DAILY_LIMIT`, `BRAVE_DAILY_LIMIT`, `OSM_DAILY_LIMIT`, optional AI limits) — never hardcode Google demo-key limits. Expose check/consume/increment, exhaustion checks, and graceful skip signal; if both Redis and `AppSetting` are unavailable, treat the provider as exhausted and skip to avoid quota overruns. Add per-provider cooldown tracking used by `AiProviderChain` (default 3600s, configurable via `AI_PROVIDER_COOLDOWN_SECONDS`). Store only counters/cooldown metadata, never search results.
- **Verification**: Unit tests cover increments, exhaustion skip, AppSetting fallback when Redis throws, cooldown set/expiry, and daily rollover reset.
- **Git Commit**: `Add provider quota and cooldown service with Redis and AppSetting fallback`

### Task 3.12: Extend DedupService Matching Priority with OSM ID and Distance-Aware Fuzzy Match

- **Target Files**:
  - `packages/core/src/services/dedup.service.ts`
  - `packages/core/test/dedup.service.test.ts`
- **Responsibility**: Extend the `DedupService` cascade to match priority: Google Place ID > `osmId` > canonical Facebook URL > canonical domain > E.164 phone > fuzzy name + distance under about 150 m (same city, Haversine on `latitude`/`longitude`; fall back to same-city name similarity when coordinates are missing). Ensure `P2002` handling also covers the new `osmId` unique index.
- **Verification**: Unit tests with mocked Prisma verify each priority level, the ~150 m distance boundary, same-city requirement, coordinate-missing fallback, and `osmId` race-condition handling.
- **Git Commit**: `Extend deduplication cascade with OSM ID and distance-aware fuzzy matching`

### Task 3.13: Implement DiscoveryOrchestrator with Verify-Mode Google Enrichment and Partial Jobs

- **Target Files**:
  - `packages/core/src/services/discovery-orchestrator.service.ts`
  - `packages/core/src/services/discovery-orchestrator.service.test.ts`
- **Responsibility**: Implement `DiscoveryOrchestrator` in `packages/core` that runs enabled discovery providers (OSM Overpass, Brave Search, mock), merges results through `DedupService`, and gates each provider call with `ProviderQuota`. For leads from other sources, invoke Google Places verify mode (name + area, `websiteUri` only) to decide whether an independent website exists, persisting Place ID and `refreshAfter`. When a provider is exhausted, skip it gracefully and mark the search job `PARTIAL` so it is resumable next day when daily counters reset (dedup keeps resumes idempotent). Never cache raw provider search results.
- **Verification**: Unit tests with mocked providers/quota assert merge/dedup, verify-mode enrichment for non-Google leads, partial marking on exhaustion, and resumability after quota reset.
- **Git Commit**: `Add discovery orchestrator with verify-mode enrichment and partial-job handling`

### Task 3.14: Document Google Places Demo Key, OpenStreetMap ODbL Attribution, and AI Provider Privacy Policies

- **Target Files**:
  - `docs/compliance/google-places-policy.md`
  - `docs/compliance/osm-attribution.md`
  - `docs/compliance/ai-provider-privacy.md`
- **Responsibility**: Document compliance policies: (1) Google Places demo-key prototype-only usage, per-API daily limits not hardcoded, production standard key + terms review, verify-mode-only lookups, permanent Place ID, short-lived cache for other Places fields governed by `refreshAfter`; (2) OpenStreetMap ODbL storage allowance with attribution `© OpenStreetMap contributors`, Overpass usage limits (small areas, one request at a time, delay/timeout/backoff), and attribution placement in README and UI footer; (3) AI providers receive only public business evidence (name, category, public snippets, source URLs), never user data/internal notes, and no provider data-sharing or training program is enabled.
- **Verification**: Review documents against plan compliance section and confirm all required attribution and privacy statements are present.
- **Git Commit**: `Document Google Places, OpenStreetMap, and AI provider compliance policies`

### Task 3.15: Write Unit and Integration Tests for Discovery Pipeline

- **Target Files**:
  - `packages/core/test/discovery-provider.test.ts`
- **Responsibility**: Write comprehensive mocked tests for `OsmOverpassProvider`, Google Places verify mode, `BraveSearchProvider`, `ProviderQuota`, extended dedup matching, `DiscoveryOrchestrator` (partial/resume), ingestion deduplication, and mock provider OSM-style/Places-style data shapes.
- **Verification**: Run `pnpm test` and assert all discovery tests pass.
- **Git Commit**: `Add unit and integration tests for discovery providers, orchestrator, and quotas`

### Task 3.16: Add OpenStreetMap Attribution Footer to Dashboard UI

- **Target Files**:
  - `apps/web/src/components/layout/footer.tsx`
  - `apps/web/src/app/(dashboard)/layout.tsx`
- **Responsibility**: Add a dashboard footer (rendered in the dashboard layout) displaying the OpenStreetMap attribution text and link: **"© OpenStreetMap contributors"** (linking to `https://www.openstreetmap.org/copyright`) wherever OSM-derived lead data is shown. README attribution is added in Task 8.6.
- **Verification**: Render dashboard layout and confirm the attribution text/link appears in the footer; include a component test or manual visual check.
- **Git Commit**: `Add OpenStreetMap attribution footer to dashboard layout`

---

## Phase 4: Facebook Discovery, Optional Meta Graph & Safe Website Verification (packages/core)

### Task 4.1: Implement Facebook URL Canonicalizer and Page Extractor

- **Target Files**:
  - `packages/core/src/utils/facebook-url.ts`
  - `packages/core/src/utils/facebook-url.test.ts`
- **Responsibility**: Implement utility normalizing various Facebook URL formats (`fb.com/...`, `m.facebook.com/...`, tracking params `?ref=...`) into canonical `https://facebook.com/<slug-or-id>`.
- **Verification**: Run unit tests on varied mobile and desktop Facebook URLs.
- **Git Commit**: `Implement Facebook URL canonicalizer and tracking parameter stripper`

### Task 4.2: Implement Optional Meta Graph API Provider

- **Target Files**:
  - `packages/core/src/providers/facebook/meta-graph.provider.ts`
- **Responsibility**: Implement optional `MetaGraphProvider` fetching public page name and verification status when access tokens are provided. Gracefully returns unconfigured status when credentials or permissions are missing.
- **Verification**: Verify provider returns clean empty result without throwing when credentials are omitted.
- **Git Commit**: `Implement optional Meta Graph API provider with missing permission fallback`

### Task 4.3: Implement SSRF Firewall and IP Address Validator

- **Target Files**:
  - `packages/core/src/utils/ssrf-guard.ts`
  - `packages/core/src/utils/ssrf-guard.test.ts`
- **Responsibility**: Implement SSRF guard resolving hostnames via `dns.promises.lookup()` and blocking private RFC 1918 subnets, loopbacks (`127.0.0.1`), cloud metadata (`169.254.169.254`), and IPv6 equivalents.
- **Verification**: Assert probe throws SSRF security exception for `localhost`, `10.0.0.1`, and `169.254.169.254`.
- **Git Commit**: `Implement SSRF protection utility with DNS resolution and private IP blocking`

### Task 4.4: Implement Safe HTTP Probe Service

- **Target Files**:
  - `packages/core/src/services/safe-http.service.ts`
- **Responsibility**: Implement safe HTTP client enforcing 5-second timeout, maximum 3 redirects (each validated against SSRF guard), 2MB stream size cap, and strict `http:`/`https:` protocol restriction.
- **Verification**: Verify probe terminates when response exceeds size limit or times out.
- **Git Commit**: `Implement safe HTTP probe service with redirect capping and size limits`

### Task 4.5: Implement Social Media and Marketplace URL Classifier

- **Target Files**:
  - `packages/core/src/services/domain-classifier.service.ts`
- **Responsibility**: Implement domain classifier identifying social platforms and marketplaces (Facebook, Instagram, TikTok, YouTube, Daraz, Bikroy). Links to these services are cataloged as social profiles and do not qualify as independent websites.
- **Verification**: Test classifier against Facebook URLs, Daraz store links, and independent `.com` domains.
- **Git Commit**: `Implement social media and marketplace domain classifier`

### Task 4.6: Implement WebsiteCheckerService with Identity and Parked Domain Detection

- **Target Files**:
  - `packages/core/src/services/website-checker.service.ts`
  - `packages/core/src/services/website-checker.service.test.ts`
- **Responsibility**: Implement full `WebsiteCheckerService` classifying status:
  - `NO_WEBSITE_FOUND`: No candidate URL discovered; OR candidate is exclusively social/marketplace; OR DNS NXDOMAIN; OR response body contains any keyword from `PARKED_DOMAIN_KEYWORDS`.
  - `UNKNOWN`: Probe timed out or failed with network/TLS/5xx error.
  - `HAS_WEBSITE`: Resolves to public IP, responds HTTP 200/3xx, serves HTML with a non-empty `<title>`, does NOT match parked domain keywords, and business name tokens match title/meta tags.
- **Verification**: Test each branch and confirm probe evidence snippet and timestamp are recorded.
- **Git Commit**: `Implement website verification service with diagnostic status classification`

### Task 4.7: Write Unit Tests for Website Verification and SSRF Shield

- **Target Files**:
  - `packages/core/test/website-checker.test.ts`
- **Responsibility**: Write automated tests covering SSRF blocks, status classification rules, parked domain detection, and evidence recording.
- **Verification**: Run `pnpm test` and assert all security and website check tests pass.
- **Git Commit**: `Add unit tests for SSRF firewall and website status classification`

---

## Phase 5: Contact Extraction & AI Qualification Engine (packages/core)

### Task 5.1: Implement ContactExtractorService for Public Phone and Email

- **Target Files**:
  - `packages/core/src/services/contact-extractor.service.ts`
- **Responsibility**: Implement regex-based extraction of public phone numbers and email addresses from public page text and meta descriptions (plus provider fields permitted by policy, e.g. OSM phone/website tags). Validate emails via RFC 5322 regex and normalize phones to E.164. Do not source contacts from persisted Google Places name/phone/address fields beyond the short-lived TTL cache policy.
- **Verification**: Verify extraction handles mixed Bangladeshi phone representations and filters placeholder emails.
- **Git Commit**: `Implement public contact extractor for phone numbers and email addresses`

### Task 5.2: Implement Contact Verification and Source Attribution Logging

- **Target Files**:
  - `packages/core/src/services/contact-verification.service.ts`
- **Responsibility**: Ensure every created `LeadContact` record includes a mandatory `sourceUrl`, `extractedAt` timestamp, and `ContactType` enum (`PHONE`, `EMAIL`, `WHATSAPP`, `CONTACT_PAGE`).
- **Verification**: Attempt creating a contact without sourceUrl and assert Prisma validation fails.
- **Git Commit**: `Add mandatory source attribution and timestamp logging for lead contacts`

### Task 5.3: Define Unified AI Provider Interface and Qualification Zod Schema

- **Target Files**:
  - `packages/core/src/providers/ai/ai.interface.ts`
  - `packages/shared/src/schemas/qualification.ts`
  - `packages/shared/src/schemas/index.ts`
- **Responsibility**: Define one provider interface `qualify(input: QualificationInput) -> QualificationJson` implemented by all AI providers, validated by the same shared Zod schema (including `hasProductShowcase` + `productEvidenceSnippet`, `hasOnlineOrdering` + `orderingEvidenceSnippet`, summary, pitch, outreach angle). `QualificationInput` may contain only public business evidence — name, category, public snippets, source URLs, outreach language — and must exclude user data, internal notes, and activity history. Provider results carry `providerName` and `modelName`; provider failures are classified (quota/429, 5xx/timeout, bad-request 4xx, schema-invalid).
- **Verification**: TypeScript compiles and Zod schema unit tests accept valid and reject invalid/partial qualification JSON.
- **Git Commit**: `Define unified AI provider contract and qualification validation schema`

### Task 5.4: Setup @google/genai SDK Wrapper with Dynamic Model Selection

- **Target Files**:
  - `packages/core/src/providers/ai/gemini-client.ts`
- **Responsibility**: Initialize official `@google/genai` client using `process.env.GEMINI_API_KEY` and `process.env.GEMINI_MODEL` with runtime validation ensuring the model name is never hardcoded and no default model is assumed. A missing key means Gemini is unavailable and skipped, not an error.
- **Verification**: Verify client initializes when key+model are set and reports unavailable/skipped when `GEMINI_API_KEY` is missing.
- **Git Commit**: `Configure official Google GenAI client with environment-driven model selection`

### Task 5.5: Implement GeminiProvider with Structured Output and Zod Validation

- **Target Files**:
  - `packages/core/src/providers/ai/gemini.provider.ts`
  - `packages/core/src/providers/ai/gemini.provider.test.ts`
- **Responsibility**: Implement `GeminiProvider` using `@google/genai` with strict JSON schema enforcement (`responseSchema`) through the unified `qualify(input)` interface. Validate output with the shared Zod schema; invalid output counts as a provider failure. Classify errors (429/quota with bounded exponential backoff, 5xx/timeout, bad-request 4xx). Enforce optional daily cap via `ProviderQuota` (`GEMINI_DAILY_LIMIT`) and per-call delay. Return `providerName=gemini` and `modelName` from `GEMINI_MODEL`.
- **Verification**: Mocked SDK tests verify structured request, Zod validation, invalid-output failure, and error classification.
- **Git Commit**: `Implement Gemini qualification provider with structured output validation`

### Task 5.6: Implement GrokProvider for xAI OpenAI-Compatible API

- **Target Files**:
  - `packages/core/src/providers/ai/grok.provider.ts`
  - `packages/core/src/providers/ai/grok.provider.test.ts`
- **Responsibility**: Implement `GrokProvider` using xAI's OpenAI-compatible API with base URL, model, and key read from env only (`XAI_BASE_URL`, `XAI_MODEL`, `XAI_API_KEY`). Implement the unified `qualify(input)` interface with the same shared Zod validation, error classification, and optional `GROK_DAILY_LIMIT` check. Missing key/model/base URL skips the provider without error. Return `providerName=grok` and the env model name.
- **Verification**: Mocked HTTP tests verify request construction from env, Zod validation, invalid JSON/schema failure, and missing-config skip.
- **Git Commit**: `Implement Grok qualification provider using environment-configured xAI API`

### Task 5.7: Implement Generic OpenAiCompatibleProvider for Env-Only Providers

- **Target Files**:
  - `packages/core/src/providers/ai/openai-compatible.provider.ts`
  - `packages/core/src/providers/ai/openai-compatible.provider.test.ts`
- **Responsibility**: Implement a generic `OpenAiCompatibleProvider` configured entirely through environment variables (`OPENAI_COMPAT_NAME`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL`) so other free-tier providers can be added without code changes. Same unified `qualify(input)` interface, shared Zod validation, error classification, and reporting of `providerName` from `OPENAI_COMPAT_NAME` and env `modelName`. Missing any required var skips registration without error.
- **Verification**: Unit test registers and calls the provider using only env values; verify missing vars skip and invalid output fails validation.
- **Git Commit**: `Add generic OpenAI-compatible AI provider configured through environment`

### Task 5.8: Implement Mock AI Qualification Provider

- **Target Files**:
  - `packages/core/src/providers/ai/mock-ai.provider.ts`
- **Responsibility**: Implement the mock AI provider through the unified `qualify(input)` interface returning realistic structured qualification JSON (Bangla/English sales pitch, product catalog summary, evidence snippets) when `USE_MOCK_PROVIDERS=true`, with `providerName=mock` and `modelName=mock`.
- **Verification**: Verify mock provider returns structured responses conforming to the shared qualification Zod schema.
- **Git Commit**: `Implement mock AI qualification provider for offline testing and development`

### Task 5.9: Implement AiProviderChain with Fallback, Cooldown, and Call Pacing

- **Target Files**:
  - `packages/core/src/providers/ai/ai-provider.chain.ts`
- **Responsibility**: Implement `AiProviderChain` that builds the ordered provider list from `AI_PROVIDER_ORDER` via the provider factory, skipping providers without keys/config (not an error). Fall through to the next provider on 429/quota, 5xx, timeouts, and schema-validation failures. Do **not** fall through on bad-request 4xx: stop and log those as bugs (non-retryable). After a quota error set a per-provider cooldown via `ProviderQuota` (default 1 hour, configurable `AI_PROVIDER_COOLDOWN_SECONDS`) and skip cooled-down providers on subsequent calls. Add a delay between outbound calls (`AI_CALL_DELAY_MS`, default 1000ms) and bounded exponential backoff on 429 before cooldown/fallthrough. Return the successful qualification with `providerName`/`modelName`, or a structured all-failed outcome without inventing any fields.
- **Verification**: TypeScript compiles; fallback/cooldown/pacing behavior is verified by the mocked provider tests added in Task 5.16.
- **Git Commit**: `Implement AI provider fallback chain with cooldowns and call pacing`

### Task 5.10: Implement Deterministic Qualification Pre-Filter and Privacy-Safe Evidence Builder

- **Target Files**:
  - `packages/core/src/services/qualification-pre-filter.service.ts`
- **Responsibility**: Implement a deterministic pre-filter that allows AI qualification only when: a Facebook URL is present, `websiteStatus` is not `HAS_WEBSITE`, and the lead has at least one public phone contact. Build the privacy-safe qualification input containing only public business evidence (name, category, public snippets, source URLs) — never user data, internal notes, or internal metadata. Compute SHA-256 `evidenceHash` of that public evidence and signal skip when unchanged since the last qualification.
- **Verification**: TypeScript compiles; gate rejection, unchanged-hash skip, and privacy payload behavior are verified by the tests added in Task 5.16.
- **Git Commit**: `Add deterministic qualification pre-filter and privacy-safe evidence builder`

### Task 5.11: Implement AiLeadQualificationService with Pre-Filter, Fallback Chain, and Failure State

- **Target Files**:
  - `packages/core/src/services/ai-qualification.service.ts`
  - `packages/core/src/services/ai-qualification.service.test.ts`
- **Responsibility**: Implement `AiLeadQualificationService` orchestrating: deterministic pre-filter (reject → set `Lead.qualificationStatus=FAILED`, no AI call) → evidence-hash unchanged skip → `AiProviderChain` → Zod validation. On success persist `AiQualification` including `providerName`, `modelName`, `evidenceHash`, `rawModelResponse`, and set `Lead.qualificationStatus=QUALIFIED`; then recalculate deterministic score. If all providers fail, set `Lead.qualificationStatus=PENDING`, persist no invented/default AI fields, and throw a retryable error so BullMQ retries later with exponential backoff. If a bad-request 4xx bug stops the chain, log it and set `FAILED` (non-retryable). Zero contact hallucination guardrails.
- **Verification**: Mocked tests verify success persistence with provider/model, pre-filter FAILED state, all-providers-fail PENDING state with no AI field defaults, bad-request FAILED state, and unchanged-hash skip.
- **Git Commit**: `Implement AI qualification service with pre-filter and fallback chain`

### Task 5.12: Implement Deterministic Lead Scoring Calculator

- **Target Files**:
  - `packages/core/src/services/scoring.service.ts`
  - `packages/core/src/services/scoring.service.test.ts`
- **Responsibility**: Implement deterministic 0-100 lead score calculator (independent of which AI provider answered):
  - Active Facebook: 20 pts
  - No Website: 30 pts (10 pts if UNKNOWN)
  - Public Phone: 15 pts
  - Public Email: 15 pts
  - Product Activity: 10 pts (ONLY if `hasProductShowcase === true` AND snippet is non-empty)
  - Online Ordering: 10 pts (ONLY if `hasOnlineOrdering === true` AND snippet is non-empty)
- **Verification**: Test edge cases (missing evidence, unknown website) and assert exact point calculations.
- **Git Commit**: `Implement deterministic lead scoring calculator with AI evidence validation`

### Task 5.13: Implement On-Demand Lead Re-Qualification API Endpoint

- **Target Files**:
  - `apps/api/src/controllers/lead-qualify.controller.ts`
  - `apps/api/src/routes/lead.routes.ts`
- **Responsibility**: Add `POST /api/v1/leads/:id/qualify` route allowing an authenticated user (`MEMBER` or `ADMIN`) to trigger an immediate re-qualification and score recalculation for a lead (synchronous in Phase 5; Phase 6 updates to 202 async). Respect pre-filter/evidence-hash outcomes and surface `qualificationStatus`.
- **Verification**: Trigger endpoint on seeded lead and verify score and AI summary (including provider/model) are updated.
- **Git Commit**: `Add on-demand lead re-qualification endpoint and score recalculation`

### Task 5.14: Display AI Provider and Model on Lead Details Page

- **Target Files**:
  - `apps/api/src/controllers/lead.controller.ts`
  - `apps/web/src/components/leads/ai-qualification-card.tsx`
  - `apps/web/src/app/(dashboard)/leads/[id]/page.tsx`
- **Responsibility**: Include `providerName`, `modelName`, and `qualificationStatus` from `AiQualification`/`Lead` in the lead detail API response, and render the AI provider and model name on the lead details AI card (show PENDING/FAILED state clearly when no qualification exists yet).
- **Verification**: Open a lead details page and verify provider name and model name display for a qualified lead and pending/failed state displays correctly otherwise.
- **Git Commit**: `Show AI provider and model details on lead details page`

### Task 5.15: Write Unit Tests for Contact Extraction and Scoring

- **Target Files**:
  - `packages/core/test/scoring-calculator.test.ts`
  - `packages/core/test/contact-extractor.test.ts`
- **Responsibility**: Write automated tests verifying phone extraction accuracy and lead scoring matrix calculations (scoring identical regardless of AI provider).
- **Verification**: Run `pnpm test` and assert all scoring and contact extraction tests pass.
- **Git Commit**: `Add automated unit tests for contact extraction and scoring calculator`

### Task 5.16: Write Unit Tests for AI Pre-Filter, Provider Chain, and Fallback Behavior

- **Target Files**:
  - `packages/core/test/ai-provider-chain.test.ts`
  - `packages/core/test/qualification-pre-filter.test.ts`
- **Responsibility**: Write mocked-provider tests covering: 429 then fallback success; all providers fail (PENDING state, no invented fields); invalid JSON/schema falls through to next provider; cooldown skips a provider after quota error; missing key skips a provider without error; bad-request 4xx does not fall through and logs a bug; evidence hash unchanged skips AI; privacy payload contains only public business evidence (no notes/user data).
- **Verification**: Run `pnpm test` and assert all fallback and pre-filter tests pass.
- **Git Commit**: `Add tests for AI fallback chain, cooldowns, and qualification pre-filter`

---

## Phase 6: BullMQ Background Queue & Worker Daemon

### Task 6.1: Initialize Worker Daemon and Redis Queue Connections

- **Target Files**:
  - `apps/worker/package.json`
  - `apps/worker/tsconfig.json`
  - `apps/worker/src/config/redis.ts`
  - `apps/worker/src/queues/index.ts`
  - `apps/worker/src/index.ts`
- **Responsibility**: Scaffold `apps/worker` daemon connecting to Redis 7 and initialize BullMQ queues (`discovery-queue`, `verification-queue`, `qualification-queue`, `export-queue`, `browser-inspect-queue`).
- **Verification**: Start worker with `pnpm --filter @dokanmela/worker dev` and verify Redis connection succeeds.
- **Git Commit**: `Initialize BullMQ background worker daemon and Redis queue connections`

### Task 6.2: Implement Deterministic Job ID Generator and JobRun Tracker

- **Target Files**:
  - `apps/worker/src/services/job-run.service.ts`
  - `apps/worker/src/utils/job-id.ts`
- **Responsibility**: Implement deterministic job ID formatting (`discover:${searchJobId}`) and manage `JobRun` database records tracking attempt counts, started/finished timestamps, and error stacks.
- **Verification**: Verify worker creates and updates `JobRun` entries during job execution.
- **Git Commit**: `Implement deterministic BullMQ job ID generator and job run tracking`

### Task 6.3: Implement Discovery Queue Processor

- **Target Files**:
  - `apps/worker/src/processors/discovery.processor.ts`
- **Responsibility**: Implement discovery processor executing `DiscoveryOrchestrator` and `DiscoveryIngestionService` from `@dokanmela/core`, advancing `SearchJob.stage` through `DISCOVERING` -> `VERIFYING` -> `EXTRACTING` -> `QUALIFYING` -> `DONE`, and recording progress percentages. When `ProviderQuota` skips an exhausted provider, mark the job `JobStatus.PARTIAL` with a clear message so it can be resumed next day, and continue with remaining providers/runs.
- **Verification**: Process a test discovery job and verify `SearchJob` stage/progress update in DB; verify quota-exhausted provider produces a `PARTIAL` job that resumes after daily quota reset.
- **Git Commit**: `Implement discovery queue processor with partial-job handling and progressive stage updates`

### Task 6.4: Implement Website Verification Queue Processor

- **Target Files**:
  - `apps/worker/src/processors/verification.processor.ts`
- **Responsibility**: Implement verification processor executing `WebsiteCheckerService` from `@dokanmela/core` to update website status and save probe evidence.
- **Verification**: Enqueue lead verification and assert lead `websiteStatus` updates to verified value.
- **Git Commit**: `Implement website verification queue processor and evidence recorder`

### Task 6.5: Implement Asynchronous Qualification Processor and 202 Endpoint Update

- **Target Files**:
  - `apps/worker/src/processors/qualification.processor.ts`
  - `apps/api/src/controllers/lead-qualify.controller.ts`
- **Responsibility**: Implement qualification processor calling `AiLeadQualificationService` and `ScoringService` from `@dokanmela/core`, persisting AI insights (including `providerName`/`modelName`) and scores. Update `POST /api/v1/leads/:id/qualify` in `apps/api` to enqueue a BullMQ qualification job and return `202 Accepted` with `{ jobId, status: 'QUEUED' }`. If all AI providers fail, keep `Lead.qualificationStatus=PENDING` and throw a retryable error so BullMQ retries the job later with exponential backoff (configure attempts/backoff on the qualification queue); pre-filter rejection sets `FAILED` and completes without retry. Never invent or default AI fields.
- **Verification**: Call qualify API endpoint, assert 202 Accepted is returned and worker completes qualification asynchronously; with mocked all-provider failure verify job retries with backoff and lead stays `PENDING` without AI fields.
- **Git Commit**: `Implement asynchronous qualification queue processor and update endpoint to return 202`

### Task 6.6: Implement Optional Playwright Headless Browser Inspection Processor

- **Target Files**:
  - `apps/worker/src/processors/browser-inspect.processor.ts`
- **Responsibility**: Create headless Playwright inspection worker configured to run only when `ENABLE_BROWSER_INSPECTION=true` in a dedicated low-concurrency queue (`browser-inspect-queue`) to verify JavaScript-heavy social landing pages.
- **Verification**: Confirm worker starts cleanly and skips browser launch when flag is false.
- **Git Commit**: `Add optional Playwright headless browser inspection processor in worker`

### Task 6.7: Implement Discovery Search Job Creation and Polling API in apps/api

- **Target Files**:
  - `apps/api/src/controllers/discovery.controller.ts`
  - `apps/api/src/routes/discovery.routes.ts`
- **Responsibility**: Implement `POST /api/v1/discovery/search` (validates criteria, creates `SearchJob`, enqueues BullMQ job) and `GET /api/v1/discovery/jobs/:id` (returns progress, stage, found count, and runs). Accessible by `MEMBER` and `ADMIN`.
- **Verification**: Post a search job and poll status until completion.
- **Git Commit**: `Implement discovery job creation and real-time progress polling endpoints`

### Task 6.8: Implement Failed Search Job Retry API

- **Target Files**:
  - `apps/api/src/controllers/discovery-retry.controller.ts`
- **Responsibility**: Implement `POST /api/v1/discovery/jobs/:id/retry` allowing authenticated users (`MEMBER` and `ADMIN`) to retry failed search jobs and resume `PARTIAL` jobs (e.g. next day after daily quota reset). Creates a new `JobRun` record and enqueues BullMQ retry job; dedup keeps resumes idempotent.
- **Verification**: Retry a failed job and assert stage resets to `QUEUED` and a new job run begins; verify a `PARTIAL` job can be resumed after quota reset without duplicate leads.
- **Git Commit**: `Implement search job retry endpoint with new run instance tracking`

### Task 6.9: Implement Worker Graceful Shutdown Handlers

- **Target Files**:
  - `apps/worker/src/utils/shutdown.ts`
- **Responsibility**: Implement graceful termination on `SIGINT` and `SIGTERM` signals, pausing queue consumption, allowing active jobs to finish, and closing database and Redis connections.
- **Verification**: Send `SIGTERM` to worker and verify logs show clean queue drain and disconnect.
- **Git Commit**: `Implement graceful shutdown handlers for background worker daemon`

### Task 6.10: Write Integration Tests for Worker Queue Execution

- **Target Files**:
  - `apps/worker/test/queue-processors.test.ts`
- **Responsibility**: Write automated tests simulating end-to-end background job dispatch and stage progression with mock providers, including `PARTIAL` discovery jobs skipped by exhausted `ProviderQuota` (resumable next day) and qualification jobs retrying with exponential backoff while `qualificationStatus` stays `PENDING`.
- **Verification**: Run `pnpm --filter @dokanmela/worker test` and assert all queue tests pass.
- **Git Commit**: `Add integration tests for worker queue processors and job stage transitions`

---

## Phase 7: Google Sheets API Integration & CSV Exporter

### Task 7.1: Implement Streaming CSV Export API with Injection Protection

- **Target Files**:
  - `apps/api/src/controllers/csv-export.controller.ts`
  - `apps/api/src/routes/export.routes.ts`
- **Responsibility**: Implement `GET /api/v1/leads/export/csv` streaming filtered leads as a formatted CSV attachment (`Content-Type: text/csv`). Neutralize formula injection by prefixing any cell value starting with `=`, `+`, `-`, or `@` with a single quote `'`.
- **Verification**: Send request with filter `minScore=70` and assert returned CSV contains sanitized fields.
- **Git Commit**: `Implement streaming CSV export endpoint with formula injection protection`

### Task 7.2: Implement Google Sheets Service Account Client in packages/core

- **Target Files**:
  - `packages/core/src/providers/sheets/google-sheets.client.ts`
- **Responsibility**: Implement Google Sheets API v4 client using Service Account credentials from environment variables, initializing authenticated `sheets_v4` client without exposing keys.
- **Verification**: Test client initializes properly and handles invalid service account JSON gracefully.
- **Git Commit**: `Implement Google Sheets API Service Account authentication client`

### Task 7.3: Implement Sheet Header Initialization and Row Appender

- **Target Files**:
  - `packages/core/src/services/sheets-export.service.ts`
- **Responsibility**: Implement export service checking if spreadsheet contains required headers and appending rows matching the 14 exact columns:
  `Business Name`, `Category`, `Location`, `Facebook URL`, `Website URL`, `Website Status`, `Phone`, `Email`, `WhatsApp`, `Lead Score`, `Lead Status`, `Source URL`, `Contact Verification`, `Date Collected`.
- **Verification**: Unit test row mapping ensuring all 14 columns map correctly to lead records.
- **Git Commit**: `Implement spreadsheet header initialization and idempotent row appending`

### Task 7.4: Implement Export History Tracking and Duplicate Prevention

- **Target Files**:
  - `packages/core/src/services/export-history.service.ts`
- **Responsibility**: Log export operations in `ExportHistory` and `ExportLeadItem`. Filter out previously exported leads when requested to prevent duplicate rows in customer spreadsheets.
- **Verification**: Run two exports on the same lead set and assert duplicates are filtered.
- **Git Commit**: `Implement export history logging and duplicate export prevention`

### Task 7.5: Implement Google Sheets Export Endpoints and Worker Queue Processor

- **Target Files**:
  - `apps/api/src/controllers/sheets-export.controller.ts`
  - `apps/api/src/routes/export.routes.ts`
  - `apps/worker/src/processors/export.processor.ts`
- **Responsibility**: Implement `POST /api/v1/leads/export/sheets` in `apps/api` enqueuing an export job to BullMQ `export-queue`. Implement the worker processor executing the export via `SheetsExportService` from `@dokanmela/core`. Also add `POST /api/v1/settings/sheets/test` to test connectivity.
- **Verification**: Trigger export via API and verify worker processes the export job in the background.
- **Git Commit**: `Implement Google Sheets export endpoints and worker queue processor`

### Task 7.6: Wire Google Sheets Export to Leads Bulk Action Bar

- **Target Files**:
  - `apps/web/src/components/leads/bulk-action-bar.tsx`
- **Responsibility**: Add "Export to Google Sheets" action button to the existing bulk action bar, triggering `POST /api/v1/leads/export/sheets` for selected lead IDs with loading feedback and toast notifications. (Wires up to existing Sheets config from Task 2.16 without duplicate components).
- **Verification**: Select leads in table, click "Export to Google Sheets", and assert API request succeeds.
- **Git Commit**: `Connect Google Sheets export trigger to leads table bulk action bar`

### Task 7.7: Write Unit and Integration Tests for Export Services

- **Target Files**:
  - `packages/core/test/sheets-export.test.ts`
- **Responsibility**: Write automated tests for CSV streaming, injection neutralization, and Google Sheets row formatting with mocked Google APIs.
- **Verification**: Run `pnpm test` and assert all export tests pass.
- **Git Commit**: `Add unit and integration tests for CSV and Google Sheets export services`

---

## Phase 8: End-to-End Testing, Security Hardening, Redis Caching & Deployment Assets

### Task 8.1: Write Full End-to-End Pipeline Integration Test

- **Target Files**:
  - `apps/api/test/e2e-pipeline.test.ts`
- **Responsibility**: Implement comprehensive integration test executing the complete pipeline: create search job -> discover leads -> verify website -> extract contacts -> AI qualify -> score -> export (mocking external Google Sheets network call).
- **Verification**: Run test suite and assert all pipeline stages complete successfully with valid outputs.
- **Git Commit**: `Add end-to-end integration test covering complete lead discovery pipeline`

### Task 8.2: Implement Security Audit Logging Middleware

- **Target Files**:
  - `apps/api/src/middleware/audit-logger.ts`
- **Responsibility**: Implement audit logging recording all sensitive actions (lead status change, notes, job retries, user creation, exports) into the `ActivityLog` table with IP address and user ID.
- **Verification**: Perform status change and verify `ActivityLog` record is created.
- **Git Commit**: `Implement administrative security audit logging middleware`

### Task 8.3: Switch Rate Limiting to Redis Store and Enforce Security Headers

- **Target Files**:
  - `apps/api/src/middleware/rateLimiter.ts`
  - `apps/api/src/middleware/security.ts`
- **Responsibility**: Switch API rate limiting from in-memory to Redis store (`rate-limit-redis`) for distributed multi-instance deployment and enforce strict security headers (Content Security Policy, X-Frame-Options: DENY, Referrer-Policy: strict-origin-when-cross-origin).
- **Verification**: Inspect response headers on API requests and verify Redis keys are created for rate limits.
- **Git Commit**: `Switch API rate limiting to Redis store and configure production security headers`

### Task 8.4: Implement Redis Caching Layer with Fail-Open CacheService in packages/core

- **Target Files**:
  - `packages/core/src/services/cache.service.ts`
  - `packages/core/src/services/cache.service.test.ts`
  - `apps/api/src/controllers/analytics.controller.ts`
  - `packages/core/src/services/website-checker.service.ts`
- **Responsibility**: Implement `CacheService` in `packages/core` connecting to Redis:
  - Fail-open: If Redis is down, log warning and continue without failing operations.
  - Bypass: Support `?refresh=true` query param.
  - Keys and TTLs: Website check results (`website-check:${normalizedDomain}`, TTL 24h), Analytics overview (`analytics:overview`, TTL 60s).
  - AI qualification evidence check: Skips the AI call if SHA-256 evidence hash matches.
  - Raw Brave/Places search results are never cached; Google Places non-ID fields are only short-lived cache entries governed by `LeadSource.refreshAfter`.
  - `ProviderQuota` daily counters/cooldown markers may use Redis with `AppSetting` fallback (operational data, not search content).
- **Verification**: Run tests asserting cache hits, cache bypass with `?refresh=true`, and fail-open behavior when Redis client mock throws.
- **Git Commit**: `Implement fail-open Redis caching layer and integrate into analytics and verification`

### Task 8.5: Create Production Multi-Stage Dockerfiles

- **Target Files**:
  - `apps/api/Dockerfile`
  - `apps/web/Dockerfile`
  - `apps/worker/Dockerfile`
  - `docker-compose.prod.yml`
- **Responsibility**: Write optimized multi-stage Dockerfiles for Next.js web, Express API, and BullMQ worker. Worker Dockerfile keeps default image lightweight with optional browser installation flag.
- **Verification**: Run `docker build` on each Dockerfile and verify image builds cleanly.
- **Git Commit**: `Create optimized multi-stage Dockerfiles for web, api, and worker services`

### Task 8.6: Write Comprehensive Production README Documentation

- **Target Files**:
  - `README.md`
  - `docs/architecture.md`
- **Responsibility**: Write comprehensive documentation covering architecture diagrams, quickstart instructions, environment variable definitions (including AI fallback chain, provider quotas, cooldown/pacing vars), third-party compliance guidelines, and deployment steps. Include: OpenStreetMap attribution text **"© OpenStreetMap contributors"** (matching the UI footer from Task 3.16); Google Places Maps Demo Key prototype-only note with production standard-key/terms-review requirement, verify-mode behavior, and permanent Place ID / short-lived cache refresh policy; Brave transient-results audit reference; and AI provider privacy statement (only public business evidence is sent, never user data or internal notes, and no provider data-sharing/training program is enabled). Document partial discovery resumability and qualification retry behavior.
- **Verification**: Verify all markdown links and documentation sections render cleanly and all required attribution/compliance statements are present.
- **Git Commit**: `Write comprehensive system documentation and production deployment guide`

---

## Final Quality Verification Checklist (No Code Commit)

Before considering the implementation complete, run and pass all automated quality gates:

1. `pnpm typecheck` returns exit code 0 across all apps and packages.
2. `pnpm lint` returns exit code 0 with zero warnings.
3. `pnpm format:check` returns exit code 0.
4. `pnpm test` runs and passes all unit, integration, and E2E test suites.
