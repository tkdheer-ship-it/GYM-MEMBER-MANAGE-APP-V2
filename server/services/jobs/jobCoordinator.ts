import crypto from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

export type JobLeaseResult<T> =
  | { acquired: false }
  | { acquired: true; value: T; fence?: bigint; leaseLost?: boolean };

/** Per-process overlap guard with an expiring lease and heartbeat. */
export class InProcessJobCoordinator {
  private readonly leases = new Map<string, { token: symbol; expiresAt: number }>();

  constructor(
    private readonly leaseMs = 120_000,
    private readonly now: () => number = Date.now,
  ) {}

  async run<T>(key: string, work: () => Promise<T>): Promise<JobLeaseResult<T>> {
    const now = this.now();
    const previous = this.leases.get(key);
    if (previous && previous.expiresAt > now) return { acquired: false };

    const token = Symbol(key);
    this.leases.set(key, { token, expiresAt: now + this.leaseMs });
    const heartbeat = setInterval(() => {
      const current = this.leases.get(key);
      if (current?.token === token) current.expiresAt = this.now() + this.leaseMs;
    }, Math.max(100, Math.floor(this.leaseMs / 3)));
    heartbeat.unref?.();
    try {
      return { acquired: true, value: await work() };
    } finally {
      clearInterval(heartbeat);
      if (this.leases.get(key)?.token === token) this.leases.delete(key);
    }
  }
}

export const inProcessJobCoordinator = new InProcessJobCoordinator();

export interface FencedJobLeaseStore {
  acquire(key: string, token: string, leaseMs: number): Promise<bigint | null>;
  renew(key: string, token: string, fence: bigint, leaseMs: number): Promise<boolean>;
  release(key: string, token: string, fence: bigint): Promise<boolean>;
}

/** PostgreSQL atomic lease operations. Tokens and monotonic fences guard stale owners. */
export function prismaFencedJobLeaseStore(prisma: Pick<PrismaClient, '$queryRaw'>): FencedJobLeaseStore {
  return {
    async acquire(key, token, leaseMs) {
      const rows = await prisma.$queryRaw<Array<{ fence: bigint }>>`
        INSERT INTO "AutomationJobLease" ("key", "token", "fence", "leaseExpiresAt", "heartbeatAt", "createdAt", "updatedAt")
        VALUES (${key}, ${token}, 1, CURRENT_TIMESTAMP + (${leaseMs} * INTERVAL '1 millisecond'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT ("key") DO UPDATE SET
          "token" = EXCLUDED."token",
          "fence" = "AutomationJobLease"."fence" + 1,
          "leaseExpiresAt" = EXCLUDED."leaseExpiresAt",
          "heartbeatAt" = CURRENT_TIMESTAMP,
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "AutomationJobLease"."leaseExpiresAt" <= CURRENT_TIMESTAMP
        RETURNING "fence"
      `;
      return rows.length ? BigInt(rows[0].fence) : null;
    },
    async renew(key, token, fence, leaseMs) {
      const rows = await prisma.$queryRaw<Array<{ key: string }>>`
        UPDATE "AutomationJobLease"
        SET "leaseExpiresAt" = CURRENT_TIMESTAMP + (${leaseMs} * INTERVAL '1 millisecond'),
            "heartbeatAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "key" = ${key} AND "token" = ${token} AND "fence" = ${fence}
          AND "leaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "key"
      `;
      return rows.length === 1;
    },
    async release(key, token, fence) {
      const rows = await prisma.$queryRaw<Array<{ key: string }>>`
        UPDATE "AutomationJobLease"
        SET "leaseExpiresAt" = CURRENT_TIMESTAMP,
            "heartbeatAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "key" = ${key} AND "token" = ${token} AND "fence" = ${fence}
          AND "leaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "key"
      `;
      return rows.length === 1;
    },
  };
}

export interface JobRunHistoryStore {
  start(jobKey: string, fence: bigint): Promise<string>;
  finish(id: string, status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED', summary?: unknown, failureReason?: string): Promise<void>;
}

export function prismaJobRunHistoryStore(
  prisma: Pick<PrismaClient, 'automationJobRun'>,
  staleAfterMs = 120_000,
): JobRunHistoryStore {
  return {
    async start(jobKey, fence) {
      const now = new Date();
      await prisma.automationJobRun.updateMany({
        where: { jobKey, status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - staleAfterMs) } },
        data: { status: 'FAILED', finishedAt: now, failureReason: 'Job lease expired before completion' },
      });
      const row = await prisma.automationJobRun.create({ data: { jobKey, fence, status: 'RUNNING' }, select: { id: true } });
      return row.id;
    },
    async finish(id, status, summary, failureReason) {
      const json = summary === undefined ? undefined : JSON.parse(JSON.stringify(summary)) as Prisma.InputJsonValue;
      // A recovered run is terminal. A late stale worker must not overwrite
      // the FAILED status written by the next lease owner.
      await prisma.automationJobRun.updateMany({ where: { id, status: 'RUNNING' }, data: {
        status, finishedAt: new Date(), ...(json === undefined ? {} : { summary: json }),
        ...(failureReason ? { failureReason } : {}),
      } });
    },
  };
}

/** Durable cross-instance coordinator with an in-process overlap guard as a supplement. */
export class DatabaseJobCoordinator {
  private readonly local = new InProcessJobCoordinator();

  constructor(
    private readonly store: FencedJobLeaseStore,
    private readonly leaseMs = 120_000,
    private readonly heartbeatMs = Math.max(250, Math.floor(leaseMs / 3)),
    private readonly history?: JobRunHistoryStore,
  ) {}

  async run<T>(
    key: string,
    work: (lease: { fence: bigint }) => Promise<T>,
    isPartial: (value: T) => boolean = () => false,
  ): Promise<JobLeaseResult<T>> {
    const local = await this.local.run(key, async () => {
      const token = crypto.randomUUID();
      const fence = await this.store.acquire(key, token, this.leaseMs);
      if (fence === null) return { acquired: false } as const;
      let runId: string | undefined;
      let value: T | undefined;
      let status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' = 'FAILED';
      let failureReason: string | undefined;
      let leaseLost = false;
      let heartbeatActive = false;
      const heartbeat = setInterval(async () => {
        if (heartbeatActive || leaseLost) return;
        heartbeatActive = true;
        try {
          leaseLost = !(await this.store.renew(key, token, fence, this.leaseMs));
        } catch {
          leaseLost = true;
        } finally {
          heartbeatActive = false;
        }
      }, this.heartbeatMs);
      heartbeat.unref?.();
      try {
        runId = await this.history?.start(key, fence);
        value = await work({ fence });
        status = isPartial(value) ? 'PARTIAL' : 'SUCCEEDED';
        return { acquired: true, value, fence, get leaseLost() { return leaseLost; } };
      } catch {
        failureReason = 'Job execution failed';
        throw new Error(failureReason);
      } finally {
        clearInterval(heartbeat);
        try {
          const released = await this.store.release(key, token, fence);
          if (!released) leaseLost = true;
        } catch {
          leaseLost = true;
        }
        if (runId && this.history) {
          await this.history.finish(runId, leaseLost && status === 'SUCCEEDED' ? 'PARTIAL' : status,
            value, failureReason);
        }
      }
    });
    if (!local.acquired || !local.value.acquired) return { acquired: false };
    return { acquired: true, value: local.value.value, fence: local.value.fence, leaseLost: local.value.leaseLost };
  }
}

export interface GymRunResult<T> {
  gymId: string;
  value?: T;
  failed: boolean;
}

/** Isolate tenant failures and cap per-request fan-out. */
export async function runAcrossGyms<T>(
  gymIds: string[],
  runGym: (gymId: string) => Promise<T>,
  maxGyms = 50,
): Promise<{ results: GymRunResult<T>[]; failedGyms: number; truncated: boolean }> {
  if (!Number.isSafeInteger(maxGyms) || maxGyms < 0) {
    throw new RangeError('maxGyms must be a non-negative safe integer');
  }
  const selected = gymIds.slice(0, maxGyms);
  const results: GymRunResult<T>[] = [];
  for (const gymId of selected) {
    try {
      results.push({ gymId, value: await runGym(gymId), failed: false });
    } catch {
      results.push({ gymId, failed: true });
    }
  }
  return { results, failedGyms: results.filter(result => result.failed).length, truncated: gymIds.length > maxGyms };
}
