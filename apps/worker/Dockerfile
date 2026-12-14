# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN apk add --no-cache openssl libc6-compat && corepack enable && corepack prepare pnpm@10.34.6 --activate
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/worker/package.json apps/worker/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --filter @dokanmela/worker...

FROM deps AS builder
COPY packages/config packages/config
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/core packages/core
COPY apps/worker apps/worker
RUN pnpm --filter @dokanmela/shared build && \
    pnpm --filter @dokanmela/db build && \
    pnpm --filter @dokanmela/core build && \
    pnpm --filter @dokanmela/worker build

FROM base AS runner
ARG INSTALL_PLAYWRIGHT=false
ENV NODE_ENV=production
ENV ENABLE_BROWSER_INSPECTION=false
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 appuser
WORKDIR /app

COPY --from=builder --chown=appuser:nodejs /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --from=builder --chown=appuser:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:nodejs /app/packages/shared/package.json ./packages/shared/
COPY --from=builder --chown=appuser:nodejs /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=appuser:nodejs /app/packages/db/package.json ./packages/db/
COPY --from=builder --chown=appuser:nodejs /app/packages/db/prisma ./packages/db/prisma
COPY --from=builder --chown=appuser:nodejs /app/packages/db/dist ./packages/db/dist
COPY --from=builder --chown=appuser:nodejs /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=builder --chown=appuser:nodejs /app/packages/core/package.json ./packages/core/
COPY --from=builder --chown=appuser:nodejs /app/packages/core/dist ./packages/core/dist
COPY --from=builder --chown=appuser:nodejs /app/packages/core/node_modules ./packages/core/node_modules
COPY --from=builder --chown=appuser:nodejs /app/apps/worker/package.json ./apps/worker/
COPY --from=builder --chown=appuser:nodejs /app/apps/worker/dist ./apps/worker/dist
COPY --from=builder --chown=appuser:nodejs /app/apps/worker/node_modules ./apps/worker/node_modules

# Keep default worker image lean; optionally add Chromium when Playwright inspection is enabled.
RUN if [ "$INSTALL_PLAYWRIGHT" = "true" ]; then \
      apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont && \
      pnpm --filter @dokanmela/worker add playwright && \
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm --filter @dokanmela/worker exec playwright install-deps chromium || true; \
    fi

USER appuser

CMD ["node", "apps/worker/dist/index.js"]
