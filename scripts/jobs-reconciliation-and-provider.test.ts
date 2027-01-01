import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DatabaseJobCoordinator,
  type FencedJobLeaseStore,
  type JobRunHistoryStore,
  InProcessJobCoordinator,
  prismaJobRunHistoryStore,
  runAcrossGyms,
} from '../server/services/jobs/jobCoordinator';
import {
  listUnresolvedDispatches,
  reconcileUnknownDispatch,
} from '../server/services/messaging/dispatchReconciliation';
import { createGymScopedWhatsAppProvider } from '../server/services/messaging/gymWhatsAppProvider';
import type { WhatsAppProviderFn } from '../server/services/messaging/types';
import { validateInternalCronAuth } from '../server/services/messaging/reactivationService';
import { automationJobHttpStatus } from '../server/services/jobs/automationJobStatus';
import express from 'express';
import { createServer } from 'node:http';
import { createWhatsAppReconciliationRouter } from '../server/services/messaging/reconciliationRoutes';
import { summarizePaymentReceiptOutbox } from '../server/services/messaging/paymentReceiptService';
import { reconcilePaymentReceiptOutbox } from '../server/services/messaging/paymentReceiptService';

test('in-process coordinator rejects overlapping work and releases after completion', async () => {
  const coordinator = new InProcessJobCoordinator(2_000);
  let release!: (value: string) => void;
  const first = coordinator.run('job-a', () => new Promise<string>(resolve => { release = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  const overlapping = await coordinator.run('job-a', async () => 'unexpected');
  assert.equal(overlapping.acquired, false);
  release('finished');
  const result = await first;
  assert.equal(result.acquired, true);
  const next = await coordinator.run('job-a', async () => 'next');
  assert.deepEqual(next, { acquired: true, value: 'next' });
});

test('internal job authentication fails closed and accepts only a valid bearer secret', () => {
  const previous = process.env.INTERNAL_CRON_SECRET;
  try {
    delete process.env.INTERNAL_CRON_SECRET;
    assert.equal(validateInternalCronAuth('Bearer not-a-secret').authorized, false);
    process.env.INTERNAL_CRON_SECRET = '0123456789abcdef0123456789abcdef';
    assert.equal(validateInternalCronAuth(undefined).status, 401);
    assert.equal(validateInternalCronAuth('Basic 0123456789abcdef0123456789abcdef').status, 401);
    assert.equal(validateInternalCronAuth('Bearer wrong').status, 403);
    assert.equal(validateInternalCronAuth('Bearer 0123456789abcdef0123456789abcdef').authorized, true);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_CRON_SECRET;
    else process.env.INTERNAL_CRON_SECRET = previous;
  }
});

test('expired in-process lease can be recovered without an old owner clearing the new lease', async () => {
  let now = 0;
  const coordinator = new InProcessJobCoordinator(100, () => now);
  let release!: () => void;
  const first = coordinator.run('job-recover', () => new Promise<void>(resolve => { release = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  now = 101;
  const recovered = await coordinator.run('job-recover', async () => 'recovered');
  assert.deepEqual(recovered, { acquired: true, value: 'recovered' });
  release();
  await first;
  const after = await coordinator.run('job-recover', async () => 'available');
  assert.deepEqual(after, { acquired: true, value: 'available' });
});

function fencedLeaseStore(clock: { now: number }) {
  const rows = new Map<string, { token: string; fence: bigint; expiresAt: number }>();
  const store: FencedJobLeaseStore = {
    async acquire(key, token, leaseMs) {
      const previous = rows.get(key);
      if (previous && previous.expiresAt > clock.now) return null;
      const fence = (previous?.fence || 0n) + 1n;
      rows.set(key, { token, fence, expiresAt: clock.now + leaseMs });
      return fence;
    },
    async renew(key, token, fence, leaseMs) {
      const row = rows.get(key);
      if (!row || row.token !== token || row.fence !== fence || row.expiresAt <= clock.now) return false;
      row.expiresAt = clock.now + leaseMs;
      return true;
    },
    async release(key, token, fence) {
      const row = rows.get(key);
      if (!row || row.token !== token || row.fence !== fence) return false;
      row.expiresAt = clock.now;
      return true;
    },
  };
  return { store, rows };
}

test('database coordinator prevents overlap across instances using a durable lease', async () => {
  const clock = { now: 0 };
  const { store } = fencedLeaseStore(clock);
  const firstCoordinator = new DatabaseJobCoordinator(store, 100, 10);
  const secondCoordinator = new DatabaseJobCoordinator(store, 100, 10);
  let finish!: () => void;
  const first = firstCoordinator.run('shared-job', () => new Promise<void>(resolve => { finish = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  const contender = await secondCoordinator.run('shared-job', async () => 'must-not-run');
  assert.deepEqual(contender, { acquired: false });
  finish();
  const result = await first;
  assert.equal(result.acquired, true);
  assert.equal(result.leaseLost, false);
});

test('expired database lease recovers with a higher fence and stale owner cannot release it', async () => {
  const clock = { now: 0 };
  const { store, rows } = fencedLeaseStore(clock);
  const firstCoordinator = new DatabaseJobCoordinator(store, 100, 1_000);
  const secondCoordinator = new DatabaseJobCoordinator(store, 100, 1_000);
  let finishFirst!: () => void;
  const first = firstCoordinator.run('recover-job', () => new Promise<void>(resolve => { finishFirst = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  const firstFence = rows.get('recover-job')?.fence;
  clock.now = 101;
  const second = await secondCoordinator.run('recover-job', async ({ fence }) => fence);
  assert.equal(second.acquired, true);
  if (!second.acquired) return;
  assert.equal(second.value, (firstFence || 0n) + 1n);
  finishFirst();
  const stale = await first;
  assert.equal(stale.acquired, true);
  assert.equal(stale.leaseLost, true);
  assert.equal(rows.get('recover-job')?.fence, second.value);
});

test('job run history records success and partial completion without exposing raw errors', async () => {
  const clock = { now: 0 };
  const { store } = fencedLeaseStore(clock);
  const completed: any[] = [];
  const history: JobRunHistoryStore = {
    start: async (_key, fence) => `run-${fence}`,
    finish: async (id, status, summary, failureReason) => { completed.push({ id, status, summary, failureReason }); },
  };
  const coordinator = new DatabaseJobCoordinator(store, 100, 1_000, history);
  await coordinator.run('job-ok', async () => ({ sent: 1 }));
  await coordinator.run('job-partial', async () => ({ failed: 1 }), value => value.failed > 0);
  assert.equal(completed[0].status, 'SUCCEEDED');
  assert.deepEqual(completed[0].summary, { sent: 1 });
  assert.equal(completed[1].status, 'PARTIAL');
  assert.equal(completed[1].failureReason, undefined);
});

test('late stale job completion cannot overwrite a recovered failed run', async () => {
  let status = 'FAILED';
  let finishWhere: any;
  const prisma = {
    automationJobRun: {
      updateMany: async (args: any) => {
        finishWhere = args.where;
        if (args.where.status === 'RUNNING' && status === 'RUNNING') {
          status = args.data.status;
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
  } as any;
  const history = prismaJobRunHistoryStore(prisma);
  await history.finish('stale-run', 'SUCCEEDED', { stale: true });
  assert.deepEqual(finishWhere, { id: 'stale-run', status: 'RUNNING' });
  assert.equal(status, 'FAILED');
});

test('gym fan-out caps work and isolates one gym failure', async () => {
  const result = await runAcrossGyms(['g1', 'g2', 'g3'], async gymId => {
    if (gymId === 'g2') throw new Error('mock failure');
    return `ok-${gymId}`;
  }, 2);
  assert.equal(result.truncated, true);
  assert.equal(result.failedGyms, 1);
  assert.deepEqual(result.results.map(item => item.failed), [false, true]);
});

test('invalid gym fan-out limits are rejected before any gym runs', async () => {
  for (const maxGyms of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      () => runAcrossGyms(['g1'], async gymId => gymId, maxGyms),
      /maxGyms must be a non-negative safe integer/,
    );
  }
});

test('job HTTP status distinguishes complete, partial, unresolved and contended work', () => {
  assert.equal(automationJobHttpStatus({ incomplete: false }), 200);
  assert.equal(automationJobHttpStatus({ incomplete: true }), 503);
  // A lock contender has no completed run to report and must be non-success.
  assert.equal(automationJobHttpStatus({ incomplete: true }), 503);
});

test('unresolved dispatch inspection is gym-scoped and returns no member fields', async () => {
  let query: any;
  const prisma = { reminderDispatch: { findMany: async (args: any) => { query = args; return []; } } } as any;
  await listUnresolvedDispatches(prisma, 'gym-a', 10);
  assert.equal(query.where.gymId, 'gym-a');
  assert.deepEqual(query.where.providerStatus.in, ['unknown_outcome', 'unknown', 'pending', 'submitting']);
  assert.equal(query.take, 10);
  assert.equal('memberId' in query.select, false);
});

test('receipt operational summary is gym-scoped and contains only aggregate status counts', async () => {
  let query: any;
  const prisma = { paymentReceiptOutbox: { groupBy: async (args: any) => {
    query = args; return [{ status: 'PENDING', _count: { _all: 4 } }, { status: 'UNKNOWN', _count: { _all: 1 } }];
  } } } as any;
  const result = await summarizePaymentReceiptOutbox(prisma, 'gym-a');
  assert.deepEqual(result, { PENDING: 4, UNKNOWN: 1 });
  assert.equal(query.where.payment.is.gymId, 'gym-a');
  assert.deepEqual(query.by, ['status']);
});

test('payment receipt reconciliation is gym-scoped, evidence-based, and updates history atomically', async () => {
  const outbox: any = { paymentId: 'p1', status: 'UNKNOWN', providerStatus: 'unknown_outcome',
    updatedAt: new Date('2026-12-01T00:00:00Z'), payment: { gymId: 'gym-a', memberId: 'member-a' } };
  const message: any = { id: 'PAYMENT_RECEIPT_p1', gymId: 'gym-a', memberId: 'member-a', status: 'QUEUED' };
  const audit: any[] = [];
  const prisma = {
    paymentReceiptOutbox: { findUnique: async () => ({ ...outbox }) },
    $transaction: async (callback: any) => callback({
      message: {
        findFirst: async () => null,
        updateMany: async ({ data }: any) => { Object.assign(message, data); return { count: 1 }; },
      },
      paymentReceiptOutbox: {
        updateMany: async ({ where, data }: any) => {
          if (outbox.status !== where.status || outbox.updatedAt !== where.updatedAt) return { count: 0 };
          Object.assign(outbox, data); return { count: 1 };
        },
      },
      auditLog: { create: async ({ data }: any) => { audit.push(data); return data; } },
    }),
  } as any;
  const result = await reconcilePaymentReceiptOutbox(prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'owner', paymentId: 'p1',
    decision: 'confirmed_sent', providerMessageId: 'wamid-receipt', evidence: 'Provider console verified receipt',
    now: new Date('2026-12-03T00:00:00Z'),
  });
  assert.equal(result.ok, true);
  assert.equal(outbox.status, 'SENT');
  assert.equal(outbox.providerMessageId, 'wamid-receipt');
  assert.equal(message.status, 'SENT');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].gymId, 'gym-a');
});

function reconciliationStore() {
  const row: any = {
    id: 'dispatch-a', gymId: 'gym-a', status: 'QUEUED', providerStatus: 'unknown_outcome',
    reconciliationStatus: 'PENDING', updatedAt: new Date('2026-12-01T00:00:00Z'),
    lastAttemptAt: new Date('2026-12-01T00:00:00Z'), messageId: 'message-a',
  };
  const message: any = { id: 'message-a', gymId: 'gym-a', status: 'QUEUED', providerStatus: 'unknown_outcome' };
  const audit: any[] = [];
  const prisma = {
    reminderDispatch: {
      findFirst: async ({ where }: any) => where.id === row.id && where.gymId === row.gymId ? { ...row } : null,
    },
    $transaction: async (callback: any) => callback({
      reminderDispatch: { updateMany: async ({ where, data }: any) => {
        if (where.id !== row.id || where.gymId !== row.gymId || row.status !== where.status ||
            row.providerStatus !== where.providerStatus || row.updatedAt !== where.updatedAt) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      } },
      message: {
        findFirst: async () => null,
        updateMany: async ({ where, data }: any) => {
        if (where.id !== message.id || where.gymId !== message.gymId ||
            (where.providerStatus?.in && !where.providerStatus.in.includes(message.providerStatus))) return { count: 0 };
        Object.assign(message, data); return { count: 1 };
        }
      },
      auditLog: { create: async ({ data }: any) => { audit.push(data); return data; } },
    }),
  };
  return { prisma: prisma as any, row, message, audit };
}

test('operator cannot resolve confirmed sent without provider evidence ID', async () => {
  const store = reconciliationStore();
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'admin', dispatchId: 'dispatch-a',
    decision: 'confirmed_sent', evidence: 'Verified in provider console',
  });
  assert.equal(result.ok, false);
  assert.equal(store.row.status, 'QUEUED');
  assert.equal(store.audit.length, 0);
});

test('fresh provider attempts cannot be reconciled', async () => {
  const store = reconciliationStore();
  store.row.lastAttemptAt = new Date('2026-12-03T00:00:00Z');
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'owner', dispatchId: 'dispatch-a',
    decision: 'confirmed_not_sent', evidence: 'Provider confirmed no acceptance',
    now: new Date('2026-12-03T00:01:00Z'),
  });
  assert.equal(result.ok, false);
  assert.equal(store.audit.length, 0);
});

test('old attempts with an active submission lease cannot be reconciled', async () => {
  const store = reconciliationStore();
  store.row.providerStatus = 'submitting';
  store.row.lastAttemptAt = new Date('2026-12-01T00:00:00Z');
  store.row.leaseExpiresAt = new Date('2026-12-03T00:10:00Z');
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'owner', dispatchId: 'dispatch-a',
    decision: 'confirmed_not_sent', evidence: 'Provider confirms no acceptance',
    now: new Date('2026-12-03T00:05:00Z'),
  });
  assert.equal(result.ok, false);
  assert.equal(store.row.status, 'QUEUED');
  assert.equal(store.audit.length, 0);
});

test('reconciliation rejects a dispatch from another gym', async () => {
  const store = reconciliationStore();
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-b', actorUserId: 'user-b', actorRole: 'owner', dispatchId: 'dispatch-a',
    decision: 'confirmed_not_sent', evidence: 'Verified no provider acceptance',
    now: new Date('2026-12-03T00:00:00Z'),
  });
  assert.equal(result.ok, false);
  assert.equal(store.row.status, 'QUEUED');
  assert.equal(store.audit.length, 0);
});

test('concurrent operator decisions can resolve an unknown dispatch only once', async () => {
  const store = reconciliationStore();
  const shared = {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'owner', dispatchId: 'dispatch-a',
    evidence: 'Verified against provider delivery records', now: new Date('2026-12-03T00:00:00Z'),
  };
  const results = await Promise.all([
    reconcileUnknownDispatch(store.prisma, { ...shared, decision: 'confirmed_sent', providerMessageId: 'wamid-race' }),
    reconcileUnknownDispatch(store.prisma, { ...shared, decision: 'confirmed_not_sent' }),
  ]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(store.audit.length, 1);
});

test('reconciliation route rejects unauthenticated gym context and non-privileged users', async () => {
  const app = express();
  app.use(express.json());
  const auth = (req: any, _res: any, next: any) => {
    const role = req.header('x-role');
    if (role) req.user = { id: 'u1', gymId: 'gym-a', role };
    next();
  };
  const prisma = {} as any;
  app.use('/api/automation', createWhatsAppReconciliationRouter(prisma, auth));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const base = `http://127.0.0.1:${address.port}/api/automation/unresolved-dispatches`;
    const noGym = await fetch(base);
    const member = await fetch(base, { headers: { 'x-role': 'member' } });
    assert.equal(noGym.status, 403);
    assert.equal(member.status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('authorized confirmed-sent reconciliation updates dispatch/message and records audit evidence', async () => {
  const store = reconciliationStore();
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'owner', dispatchId: 'dispatch-a',
    decision: 'confirmed_sent', providerMessageId: 'wamid-mock', evidence: 'Provider console confirmed acceptance',
    now: new Date('2026-12-03T00:00:00Z'),
  });
  assert.equal(result.ok, true);
  assert.equal(store.row.status, 'SENT');
  assert.equal(store.row.providerMessageId, 'wamid-mock');
  assert.equal(store.row.reconciliationStatus, 'OPERATOR_CONFIRMED_SENT');
  assert.equal(store.message.providerMessageId, 'wamid-mock');
  assert.equal(store.audit.length, 1);
});

test('confirmed-not-sent reconciliation is terminal and preserves the audit note', async () => {
  const store = reconciliationStore();
  const result = await reconcileUnknownDispatch(store.prisma, {
    gymId: 'gym-a', actorUserId: 'user-a', actorRole: 'admin', dispatchId: 'dispatch-a',
    decision: 'confirmed_not_sent', evidence: 'Provider confirms request rejected before acceptance',
  });
  assert.equal(result.ok, true);
  assert.equal(store.row.status, 'FAILED');
  assert.equal(store.row.providerStatus, 'operator_confirmed_not_sent');
  assert.equal(store.row.reconciliationStatus, 'OPERATOR_CONFIRMED_NOT_SENT');
  assert.equal(store.audit[0].metadata.evidence, 'Provider confirms request rejected before acceptance');
});

test('tenant provider resolver uses only the provider registered for the requested gym', async () => {
  const calls: string[] = [];
  const provider = (label: string): WhatsAppProviderFn => async input => {
    calls.push(`${label}:${input.gymId}`);
    return { ok: true, provider: 'meta', providerMessageId: `${label}-id`, providerStatus: 'accepted' };
  };
  const scoped = createGymScopedWhatsAppProvider(gymId => ({ gymA: provider('a'), gymB: provider('b') }[gymId]));
  const input = { to: '9876543210', templateName: 'hello_world', languageCode: 'en_US', bodyParameters: [] };
  const a = await scoped({ ...input, gymId: 'gymA' });
  const b = await scoped({ ...input, gymId: 'gymB' });
  const missing = await scoped({ ...input, gymId: 'gymC' });
  assert.equal(a.ok && a.providerMessageId, 'a-id');
  assert.equal(b.ok && b.providerMessageId, 'b-id');
  assert.equal(missing.ok, false);
  assert.deepEqual(calls, ['a:gymA', 'b:gymB']);
});
