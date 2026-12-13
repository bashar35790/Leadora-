function requireNonEmptyId(value: string, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    throw new Error(`${label} is required to generate a deterministic job ID`);
  }
  return trimmed;
}

export function getTimestampMinuteBucket(date: Date = new Date()): number {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error('A valid Date is required to compute the minute bucket');
  }
  return Math.floor(date.getTime() / 60_000);
}

/**
 * Generates deterministic job ID for discovery jobs (`discover:${searchJobId}`
 * for initial execution, or `discover:${searchJobId}:run-${runNumber}` for retries).
 */
export function buildDiscoveryJobId(
  searchJobId: string,
  runNumber?: number
): string {
  const id = requireNonEmptyId(searchJobId, 'searchJobId');

  if (runNumber !== undefined) {
    if (!Number.isInteger(runNumber) || runNumber < 1) {
      throw new Error('runNumber must be a positive integer');
    }
    if (runNumber > 1) {
      return `discover:${id}:run-${runNumber}`;
    }
  }

  return `discover:${id}`;
}

/**
 * Generates deterministic job ID for website verification (`verify:${leadId}:${minute}`).
 */
export function buildVerificationJobId(
  leadId: string,
  date: Date = new Date()
): string {
  const id = requireNonEmptyId(leadId, 'leadId');
  const minuteBucket = getTimestampMinuteBucket(date);
  return `verify:${id}:${minuteBucket}`;
}

/**
 * Generates deterministic job ID for lead AI qualification (`qualify:${leadId}`).
 */
export function buildQualificationJobId(
  leadId: string,
  runNumber?: number
): string {
  const id = requireNonEmptyId(leadId, 'leadId');

  if (runNumber !== undefined) {
    if (!Number.isInteger(runNumber) || runNumber < 1) {
      throw new Error('runNumber must be a positive integer');
    }
    if (runNumber > 1) {
      return `qualify:${id}:run-${runNumber}`;
    }
  }

  return `qualify:${id}`;
}

/**
 * Generates deterministic job ID for Google Sheets exports (`export:${exportHistoryId}`).
 */
export function buildExportJobId(exportHistoryId: string): string {
  const id = requireNonEmptyId(exportHistoryId, 'exportHistoryId');
  return `export:${id}`;
}

/**
 * Generates deterministic job ID for optional Playwright browser inspection.
 */
export function buildBrowserInspectJobId(
  leadId: string,
  date: Date = new Date()
): string {
  const id = requireNonEmptyId(leadId, 'leadId');
  const minuteBucket = getTimestampMinuteBucket(date);
  return `browser:${id}:${minuteBucket}`;
}

/**
 * BullMQ v5 rejects custom `jobId` values containing `:` unless they match
 * legacy 3-part repeatable IDs (`split(':').length === 3`). Converting `:` to `-`
 * preserves 1:1 determinism for Redis queue keys without triggering BullMQ's check.
 */
export function toBullMqSafeJobId(deterministicJobId: string): string {
  const id = requireNonEmptyId(deterministicJobId, 'deterministicJobId');
  return id.replace(/:/g, '-');
}
