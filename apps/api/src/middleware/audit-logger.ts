import type { Request, RequestHandler, Response } from 'express';
import { prisma, type Prisma } from '@dokanmela/db';

/**
 * Actions persisted in `ActivityLog.action`.
 *
 * Names are the contract between the audit trail and the lead activity feed, so
 * keep them stable once data has been written.
 */
export const AUDIT_ACTIONS = {
  LEAD_STATUS_UPDATED: 'STATUS_UPDATED',
  LEAD_NOTE_CREATED: 'NOTE_CREATED',
  LEAD_DELETED: 'LEAD_DELETED',
  DISCOVERY_JOB_RETRIED: 'JOB_RETRIED',
  USER_CREATED: 'USER_CREATED',
  LEADS_EXPORTED: 'EXPORTED',
} as const;

/** `ActivityLog.entityType` values used by audited endpoints. */
export const AUDIT_ENTITY_TYPES = {
  LEAD: 'LEAD',
  SEARCH_JOB: 'SEARCH_JOB',
  USER: 'USER',
  EXPORT: 'EXPORT',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];
export type AuditEntityType =
  (typeof AUDIT_ENTITY_TYPES)[keyof typeof AUDIT_ENTITY_TYPES];

/**
 * Values a controller can attach to `res.locals.audit` once the target entity
 * exists (created users, export history rows, ...). Route parameters cover the
 * common `/:id` case, so controllers only need this when the audited id is not
 * part of the URL.
 */
export interface AuditContext {
  /** A single audited entity. Takes precedence over `/:id` and `options.entityId`. */
  entityId?: string | null;
  /** One entry per id, used by bulk endpoints. */
  entityIds?: readonly string[] | null;
  /** Safe, non-secret details about the action (statuses, counts, formats). */
  metadata?: Record<string, unknown> | null;
}

export interface AuditLogOptions {
  action: AuditAction | string;
  entityType: AuditEntityType | string;
  /** Resolve the audited id(s) when they do not come from `res.locals.audit`. */
  entityId?: (
    req: Request,
    res: Response
  ) => string | readonly string[] | null | undefined;
  /** Static metadata descriptors merged with `res.locals.audit.metadata`. */
  metadata?: (
    req: Request,
    res: Response
  ) => Record<string, unknown> | null | undefined;
}

interface AuditRecordInput {
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

const AUDIT_LOCALS_KEY = 'audit';

export function setAuditContext(res: Response, context: AuditContext): void {
  const locals = res.locals as Record<string, unknown>;
  const current = locals[AUDIT_LOCALS_KEY];

  locals[AUDIT_LOCALS_KEY] = {
    ...(current && typeof current === 'object' ? current : {}),
    ...context,
  };
}

function readAuditContext(res: Response): AuditContext {
  const value = (res.locals as Record<string, unknown>)[AUDIT_LOCALS_KEY];

  return value && typeof value === 'object' ? (value as AuditContext) : {};
}

function dedupeIds(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];

  for (const value of values) {
    const id = typeof value === 'string' ? value.trim() : '';

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    ids.push(id);
  }

  return ids;
}

/**
 * Wraps `res.end` so the audit row is committed before the response closes.
 * Clients (and tests) therefore observe the activity entry as soon as the
 * request resolves, while failed requests (>= 400) and unauthenticated traffic
 * are not recorded.
 */
export function auditLog(options: AuditLogOptions): RequestHandler {
  return (req, res, next) => {
    const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
    let finalized = false;

    const auditedEnd = ((...args: unknown[]) => {
      if (finalized) {
        return originalEnd(...args);
      }

      finalized = true;
      const records = buildAuditRecords(req, res, options);

      if (records.length === 0) {
        return originalEnd(...args);
      }

      void persistAuditRecords(req, records).finally(() => {
        originalEnd(...args);
      });

      return res;
    }) as typeof res.end;

    res.end = auditedEnd;
    next();
  };
}

function buildAuditRecords(
  req: Request,
  res: Response,
  options: AuditLogOptions
): AuditRecordInput[] {
  // Sensitive actions always run behind `requireAuth`; recording an anonymous
  // actor would only create noise.
  if (!req.user) {
    return [];
  }

  if (res.statusCode < 200 || res.statusCode >= 400) {
    return [];
  }

  const entityIds = resolveEntityIds(req, res, options);

  if (entityIds.length === 0) {
    return [];
  }

  const metadata = resolveMetadata(req, res, options);

  return entityIds.map(entityId => ({
    action: options.action,
    entityType: options.entityType,
    entityId,
    metadata,
  }));
}

function resolveEntityIds(
  req: Request,
  res: Response,
  options: AuditLogOptions
): string[] {
  const context = readAuditContext(res);

  if (context.entityIds && context.entityIds.length > 0) {
    return dedupeIds(context.entityIds);
  }

  if (context.entityId) {
    return [context.entityId];
  }

  const resolved = options.entityId?.(req, res);

  if (Array.isArray(resolved)) {
    return dedupeIds(resolved);
  }

  if (typeof resolved === 'string' && resolved.trim()) {
    return [resolved.trim()];
  }

  return req.params?.id ? [req.params.id] : [];
}

function resolveMetadata(
  req: Request,
  res: Response,
  options: AuditLogOptions
): Record<string, unknown> | undefined {
  const declared = options.metadata?.(req, res) ?? {};
  const context = readAuditContext(res);
  const merged = {
    ...declared,
    ...(context.metadata ?? {}),
  };

  return Object.keys(merged).length > 0 ? merged : undefined;
}

async function persistAuditRecords(
  req: Request,
  records: readonly AuditRecordInput[]
): Promise<void> {
  const actorId = req.user?.id ?? null;
  const ipAddress = normalizeIpAddress(
    req.ip ?? req.socket?.remoteAddress ?? null
  );

  const data = records.map(record => ({
    userId: actorId,
    action: record.action,
    entityType: record.entityType,
    entityId: record.entityId,
    metadata: record.metadata as Prisma.InputJsonValue | undefined,
    ipAddress,
  }));

  try {
    await insertAuditRows(data);
  } catch (error) {
    if (!actorId || !isForeignKeyViolation(error)) {
      warnAuditFailure(error);
      return;
    }

    // A valid session can outlive its user row (deleted account). The audited
    // action already succeeded, so keep the entry and preserve the actor id in
    // metadata instead of failing the request.
    const fallback = data.map(record => ({
      ...record,
      userId: null,
      metadata: {
        ...((record.metadata as Record<string, unknown> | undefined) ?? {}),
        actorId,
      } as Prisma.InputJsonValue,
    }));

    try {
      await insertAuditRows(fallback);
    } catch (retryError) {
      warnAuditFailure(retryError);
    }
  }
}

interface AuditRow {
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress: string | null;
}

async function insertAuditRows(rows: readonly AuditRow[]): Promise<void> {
  const activityLog = prisma?.activityLog;
  if (!activityLog) {
    return;
  }

  if (rows.length === 1) {
    await activityLog.create({ data: rows[0] });
    return;
  }

  await activityLog.createMany({
    data: rows as Prisma.ActivityLogCreateManyInput[],
  });
}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2003'
  );
}

function normalizeIpAddress(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  return trimmed.startsWith('::ffff:')
    ? trimmed.slice('::ffff:'.length)
    : trimmed;
}

function warnAuditFailure(error: unknown): void {
  console.error('[audit-logger] Failed to record activity log entry', error);
}
