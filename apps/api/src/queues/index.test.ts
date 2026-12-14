import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  add: vi.fn(
    async (_name: string, _data: unknown, opts: { jobId: string }) => ({
      id: opts.jobId,
    })
  ),
  close: vi.fn(async () => undefined),
  instances: [] as Array<{
    name: string;
    options: unknown;
  }>,
}));

vi.mock('bullmq', () => ({
  Queue: class MockQueue {
    public name: string;
    public options: unknown;
    public add = mocks.add;
    public close = mocks.close;

    constructor(name: string, options: unknown) {
      this.name = name;
      this.options = options;
      mocks.instances.push({ name, options });
    }
  },
}));

vi.mock('../config/env.js', () => ({
  env: {
    REDIS_URL: 'redis://queue.test:6380',
  },
}));

import {
  API_QUEUES,
  buildDiscoveryDeterministicJobId,
  buildExportDeterministicJobId,
  closeApiQueues,
  enqueueDiscoveryJob,
  enqueueExportJob,
  enqueueQualificationJob,
  parseRedisConnectionOptions,
} from './index.js';

const LEAD_ID = 'c1111111-1111-4111-8111-111111111111';
const SEARCH_JOB_ID = 'a1111111-1111-4111-8111-111111111111';
const EXPORT_ID = 'e1111111-1111-4111-8111-111111111111';

describe('API queue publisher', () => {
  beforeEach(async () => {
    await closeApiQueues();
    vi.clearAllMocks();
    mocks.instances.length = 0;
  });

  it('parses Redis URLs for BullMQ connections', () => {
    expect(parseRedisConnectionOptions('redis://localhost:6379')).toMatchObject(
      {
        host: 'localhost',
        port: 6379,
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      }
    );

    expect(
      parseRedisConnectionOptions('rediss://default:s3cr3t@redis.test:6380/2')
    ).toMatchObject({
      host: 'redis.test',
      port: 6380,
      username: 'default',
      password: 's3cr3t',
      db: 2,
      tls: {},
    });
  });

  it('enqueues a qualification job with a BullMQ-safe deterministic ID', async () => {
    const result = await enqueueQualificationJob({
      leadId: LEAD_ID,
      outreachLanguage: 'en',
      force: true,
      requestedBy: 'member-1',
    });

    expect(result).toEqual({
      jobId: `qualify-${LEAD_ID}`,
      status: 'QUEUED',
    });

    expect(mocks.instances).toHaveLength(1);
    expect(mocks.instances[0].name).toBe(API_QUEUES.QUALIFICATION);
    expect(mocks.add).toHaveBeenCalledWith(
      'qualify-lead',
      {
        leadId: LEAD_ID,
        outreachLanguage: 'en',
        force: true,
        requestedBy: 'member-1',
      },
      expect.objectContaining({
        jobId: `qualify-${LEAD_ID}`,
        removeOnComplete: true,
        removeOnFail: true,
      })
    );
  });

  it('normalises omitted options to null for the worker payload', async () => {
    await enqueueQualificationJob({ leadId: LEAD_ID });

    expect(mocks.add).toHaveBeenCalledWith(
      'qualify-lead',
      {
        leadId: LEAD_ID,
        outreachLanguage: undefined,
        force: undefined,
        requestedBy: null,
      },
      expect.any(Object)
    );
  });

  it('rejects a missing lead ID', async () => {
    await expect(enqueueQualificationJob({ leadId: '   ' })).rejects.toThrow(
      /leadId is required/i
    );
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('enqueues a discovery job with deterministic domain and Redis IDs', async () => {
    const result = await enqueueDiscoveryJob({ searchJobId: SEARCH_JOB_ID });

    expect(result).toEqual({
      jobId: `discover-${SEARCH_JOB_ID}`,
      deterministicJobId: `discover:${SEARCH_JOB_ID}`,
      status: 'QUEUED',
    });

    expect(mocks.instances).toHaveLength(1);
    expect(mocks.instances[0].name).toBe(API_QUEUES.DISCOVERY);
    expect(mocks.add).toHaveBeenCalledWith(
      'discover-businesses',
      {
        searchJobId: SEARCH_JOB_ID,
        bullmqJobId: `discover:${SEARCH_JOB_ID}`,
      },
      expect.objectContaining({
        // BullMQ rejects `:` inside custom job IDs, so the Redis key is
        // colon-free while `JobRun.bullmqJobId` keeps the domain format.
        jobId: `discover-${SEARCH_JOB_ID}`,
        removeOnComplete: true,
        removeOnFail: true,
      })
    );
    expect(buildDiscoveryDeterministicJobId(SEARCH_JOB_ID)).toBe(
      `discover:${SEARCH_JOB_ID}`
    );
  });

  it('supports retry run numbering in deterministic and BullMQ discovery IDs', async () => {
    const result = await enqueueDiscoveryJob({
      searchJobId: SEARCH_JOB_ID,
      runNumber: 2,
    });

    expect(result).toEqual({
      jobId: `discover-${SEARCH_JOB_ID}-run-2`,
      deterministicJobId: `discover:${SEARCH_JOB_ID}:run-2`,
      status: 'QUEUED',
    });

    expect(mocks.add).toHaveBeenCalledWith(
      'discover-businesses',
      {
        searchJobId: SEARCH_JOB_ID,
        bullmqJobId: `discover:${SEARCH_JOB_ID}:run-2`,
      },
      expect.objectContaining({
        jobId: `discover-${SEARCH_JOB_ID}-run-2`,
      })
    );
  });

  it('rejects a missing search job ID', async () => {
    await expect(enqueueDiscoveryJob({ searchJobId: '  ' })).rejects.toThrow(
      /searchJobId is required/i
    );
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('enqueues a Sheets export with a deterministic BullMQ-safe ID', async () => {
    const result = await enqueueExportJob({
      exportHistoryId: EXPORT_ID,
      spreadsheetId: 'sheet-123',
      sheetName: 'Leads',
      leadIds: [LEAD_ID],
      requestedBy: 'member-1',
      skipDuplicates: true,
    });

    expect(result).toEqual({
      jobId: `export-${EXPORT_ID}`,
      deterministicJobId: `export:${EXPORT_ID}`,
      status: 'QUEUED',
    });
    expect(buildExportDeterministicJobId(EXPORT_ID)).toBe(
      `export:${EXPORT_ID}`
    );

    expect(mocks.instances).toHaveLength(1);
    expect(mocks.instances[0].name).toBe(API_QUEUES.EXPORT);
    expect(mocks.add).toHaveBeenCalledWith(
      'export-leads',
      {
        exportHistoryId: EXPORT_ID,
        spreadsheetId: 'sheet-123',
        sheetName: 'Leads',
        leadIds: [LEAD_ID],
        requestedBy: 'member-1',
        skipDuplicates: true,
      },
      expect.objectContaining({
        jobId: `export-${EXPORT_ID}`,
        removeOnComplete: true,
        removeOnFail: true,
      })
    );
  });

  it('rejects a missing export history ID', async () => {
    await expect(
      enqueueExportJob({ exportHistoryId: '  ', leadIds: [LEAD_ID] })
    ).rejects.toThrow(/exportHistoryId is required/i);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('closes every publisher connection once', async () => {
    await enqueueQualificationJob({ leadId: LEAD_ID });
    await enqueueDiscoveryJob({ searchJobId: SEARCH_JOB_ID });
    await enqueueExportJob({ exportHistoryId: EXPORT_ID, leadIds: [LEAD_ID] });
    await closeApiQueues();
    await closeApiQueues();

    expect(mocks.close).toHaveBeenCalledTimes(3);
  });
});
