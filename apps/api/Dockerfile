# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN apk add --no-cache openssl libc6-compat && corepack enable && corepack prepare pnpm@10.34.6 --activate
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --filter @dokanmela/api...

FROM deps AS builder
COPY packages/config packages/config
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/core packages/core
COPY apps/api apps/api
RUN pnpm --filter @dokanmela/shared build && \
    pnpm --filter @dokanmela/db build && \
    pnpm --filter @dokanmela/core build && \
    pnpm --filter @dokanmela/api build

FROM base AS runner
ENV NODE_ENV=production
ENV API_PORT=5000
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
COPY --from=builder --chown=appuser:nodejs /app/apps/api/package.json ./apps/api/
COPY --from=builder --chown=appuser:nodejs /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=appuser:nodejs /app/apps/api/node_modules ./apps/api/node_modules

USER appuser
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/server.js"]
