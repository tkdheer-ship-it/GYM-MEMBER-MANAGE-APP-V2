import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { prismaFencedJobLeaseStore, prismaJobRunHistoryStore } from '../server/services/jobs/jobCoordinator.js';
import { reserveExpiryIntent } from '../server/services/messaging/expiryReservation.js';
import { reservePendingDues } from '../server/services/messaging/pendingDuesDispatcher.js';
import { enqueuePaymentReceiptOutbox } from '../server/services/messaging/paymentReceiptService.js';
import { processReactivationForCycle } from '../server/services/messaging/reactivationService.js';
import { reserveReactivationAttempt, reserveReactivationAttemptInTransaction } from '../server/services/messaging/reactivationReservation.js';
import { receiptMessageTenantMatchesPayment } from '../server/services/messaging/paymentReceiptService.js';
import {
  claimRetryablePaymentReceiptAttempt,
  markExpiredPaymentReceiptAttemptsUnknown,
  persistMessageProviderResult,
  persistPaymentReceiptProviderResult,
  persistReactivationProviderResult,
  persistReminderDispatchProviderResult,
} from '../server/services/messaging/providerResultPersistence.js';

function phase1DatabaseUrl(): string {
  const value = process.env.PHASE1_TEST_DATABASE_URL;
  if (!value) throw new Error('Set PHASE1_TEST_DATABASE_URL to the dedicated local Phase 1 test database.');

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('PHASE1_TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('PHASE1_TEST_DATABASE_URL must use the PostgreSQL protocol.');
  }
  if (parsed.hostname !== '127.0.0.1' || parsed.port !== '5434' || parsed.pathname !== '/gym_phase1_test') {
    throw new Error('Refusing to run: PHASE1_TEST_DATABASE_URL must target 127.0.0.1:5434/gym_phase1_test exactly.');
  }
  if (decodeURIComponent(parsed.username) !== 'phase1_test_user' || !parsed.password) {
    throw new Error('Refusing to run: use the dedicated phase1_test_user database role and its test-only password.');
  }
  return value;
}

const phase1Url = phase1DatabaseUrl();
const prisma = new PrismaClient({ datasources: { db: { url: phase1Url } } });
const prefix = `p1_${randomUUID().replaceAll('-', '')}`;
const ids = {
  gymA: `${prefix}_ga`,
  gymB: `${prefix}_gb`,
  memberA: `${prefix}_ma`,
  memberB: `${prefix}_mb`,
  cycleA: `${prefix}_ca`,
  cycleB: `${prefix}_cb`,
  deleteCycle: `${prefix}_dc`,
  deletePayment: `${prefix}_dp`,
  deleteDispatch: `${prefix}_dd`,
  deleteRenewal: `${prefix}_dr`,
  restrictedPayment: `${prefix}_rp`,
  receiptPaymentA: `${prefix}_rpa`,
  receiptPaymentB: `${prefix}_rpb`,
  dispatchA: `${prefix}_da`,
  renewalA: `${prefix}_ra`,
  jobKey: `${prefix}_job`,
  expiry7Member: `${prefix}_e7m`,
  expiry7Cycle: `${prefix}_e7c`,
  expiry3Member: `${prefix}_e3m`,
  expiry3Cycle: `${prefix}_e3c`,
  expiredMember: `${prefix}_exm`,
  expiredCycle: `${prefix}_exc`,
  duesMember: `${prefix}_dum`,
  duesCycle: `${prefix}_duc`,
  serviceReceiptPayment: `${prefix}_srp`,
  reactivationMember: `${prefix}_ram`,
  reactivationCycle: `${prefix}_rac`,
};

const created = {
  gyms: new Set<string>(),
  members: new Set<string>(),
  cycles: new Set<string>(),
  payments: new Set<string>(),
  messages: new Set<string>(),
  dispatches: new Set<string>(),
  renewals: new Set<string>(),
  jobRuns: new Set<string>(),
  leaseKeys: new Set<string>(),
  configs: new Set<string>(),
};

const timestamp = () => new Date();
const isPrismaCode = (code: string) => (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

async function createGym(id: string, slug: string) {
  await prisma.gym.create({ data: { id, name: `Phase 1 ${slug}`, slug } });
  created.gyms.add(id);
}

async function createMember(id: string, gymId: string) {
  await prisma.member.create({
    data: {
      id,
      name: `Phase 1 ${id}`,
      phone: '9999999999',
      photo_url: 'phase1-test-photo',
      plan: 'Phase 1 test plan',
      status: 'active',
      start_date: '2026-01-01',
      expiry_date: '2027-01-01',
      pending_dues: 0,
      gymId,
    },
  });
  created.members.add(id);
}

async function createConsentMember(id: string, gymId: string, expiryDate: string, status = 'Active', pendingDues = 0) {
  await prisma.member.create({
    data: {
      id, name: `Phase 1 ${id}`, phone: '9999999999', photo_url: 'phase1-test-photo',
      plan: 'Phase 1 test plan', status, start_date: '2026-01-01', expiry_date: expiryDate,
      pending_dues: pendingDues, gymId, whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919999999999',
    },
  });
  created.members.add(id);
}

async function createReminderConfig(gymId: string, type: string) {
  await prisma.reminderConfig.create({ data: { gymId, type, is_active: true, template_text: 'Phase 1 test only' } });
  created.configs.add(`${gymId}:${type}`);
}

async function createCycle(id: string, gymId: string, memberId: string, cycleNumber = 1) {
  await prisma.membershipCycle.create({
    data: {
      id,
      gymId,
      memberId,
      cycleNumber,
      planName: 'Phase 1 test plan',
      planDurationMonths: 12,
      planPrice: 1200,
      startDate: '2026-01-01',
      expiryDate: '2027-01-01',
    },
  });
  created.cycles.add(id);
}

async function createPayment(id: string, gymId: string, memberId: string, cycleId: string | null = null) {
  await prisma.payment.create({
    data: { id, amount: 1200, mode: 'cash', date: '2026-01-01', status: 'paid', gymId, memberId, cycleId },
  });
  created.payments.add(id);
}

async function createDispatch(id: string, gymId: string, memberId: string, cycleId: string | null, logicalIntentKey: string) {
  await prisma.reminderDispatch.create({ data: { id, gymId, memberId, cycleId, reminderType: 'PHASE1_TEST', logicalIntentKey } });
  created.dispatches.add(id);
}

async function createRenewal(id: string, gymId: string, memberId: string, cycleId: string | null, idempotencyKey: string) {
  await prisma.renewalRequest.create({
    data: { id, idempotencyKey, gymId, memberId, cycleId, payloadHash: 'phase1-test-hash', responseBody: '{}' },
  });
  created.renewals.add(id);
}

async function cleanupCreatedRows() {
  const paymentIds = [...created.payments];
  if (paymentIds.length) await prisma.paymentReceiptOutbox.deleteMany({ where: { paymentId: { in: paymentIds } } });
  if (created.dispatches.size) await prisma.reminderDispatch.deleteMany({ where: { id: { in: [...created.dispatches] } } });
  if (created.renewals.size) await prisma.renewalRequest.deleteMany({ where: { id: { in: [...created.renewals] } } });
  if (paymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  if (created.messages.size) await prisma.message.deleteMany({ where: { id: { in: [...created.messages] } } });
  if (created.cycles.size) await prisma.membershipCycle.deleteMany({ where: { id: { in: [...created.cycles] } } });
  if (created.jobRuns.size) await prisma.automationJobRun.deleteMany({ where: { id: { in: [...created.jobRuns] } } });
  if (created.leaseKeys.size) await prisma.automationJobLease.deleteMany({ where: { key: { in: [...created.leaseKeys] } } });
  for (const key of created.configs) {
    const [gymId, type] = key.split(':');
    await prisma.reminderConfig.deleteMany({ where: { gymId, type } });
  }
  if (created.members.size) await prisma.member.deleteMany({ where: { id: { in: [...created.members] } } });
  if (created.gyms.size) await prisma.gym.deleteMany({ where: { id: { in: [...created.gyms] } } });
}

describe('Phase 1 disposable PostgreSQL integration', () => {
  before(async () => {
    await prisma.$connect();
    await createGym(ids.gymA, `${prefix}-a`);
    await createGym(ids.gymB, `${prefix}-b`);
    await createMember(ids.memberA, ids.gymA);
    await createMember(ids.memberB, ids.gymB);
  });

  after(async () => {
    try {
      await cleanupCreatedRows();
    } finally {
      await prisma.$disconnect();
    }
  });

  test('has all migrations applied and expected PostgreSQL tenant/history constraints', async () => {
    const migrationDirectories = await readdir(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true });
    const expectedMigrationNames = migrationDirectories
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort();
    assert.equal(expectedMigrationNames.length, 24, 'expected 24 migration directories in this checkout');

    const migrationRows = await prisma.$queryRaw<Array<{
      migration_name: string;
      finished_at: Date | null;
      rolled_back_at: Date | null;
    }>>`
      SELECT "migration_name", "finished_at", "rolled_back_at"
      FROM "_prisma_migrations"
    `;
    const successfulMigrations = migrationRows.filter(row => row.finished_at !== null && row.rolled_back_at === null);
    const rolledBackMigrations = migrationRows.filter(row => row.rolled_back_at !== null);
    const unresolvedMigrations = migrationRows.filter(row => row.finished_at === null && row.rolled_back_at === null);
    const successfulNames = successfulMigrations.map(row => row.migration_name).sort();

    assert.equal(migrationRows.length, 24, 'a clean disposable database should have 24 migration records');
    assert.equal(successfulMigrations.length, 24);
    assert.equal(unresolvedMigrations.length, 0, 'no migration may remain unresolved');
    assert.equal(rolledBackMigrations.length, 0, 'a clean disposable database should have no rolled-back migrations');
    assert.deepEqual(successfulNames, expectedMigrationNames, 'each migration in this checkout must be applied');
    for (const name of expectedMigrationNames) {
      assert.equal(successfulMigrations.filter(row => row.migration_name === name).length, 1,
        `${name} must appear exactly once among successful migrations`);
    }

    const constraints = await prisma.$queryRaw<Array<{
      conname: string;
      contype: string;
      confdeltype: string;
      condeferrable: boolean;
      condeferred: boolean;
    }>>`
      SELECT c.conname, c.contype::text, c.confdeltype::text, c.condeferrable, c.condeferred
      FROM pg_constraint c
      WHERE c.conname IN (
        'MembershipCycle_memberId_gymId_fkey',
        'Payment_memberId_gymId_fkey',
        'Payment_cycleId_gymId_memberId_fkey',
        'Payment_cycleId_fkey',
        'Message_memberId_gymId_fkey',
        'ReminderDispatch_memberId_gymId_fkey',
        'ReminderDispatch_cycleId_gymId_memberId_fkey',
        'ReminderDispatch_cycleId_fkey',
        'RenewalRequest_memberId_gymId_fkey',
        'RenewalRequest_cycleId_gymId_memberId_fkey',
        'RenewalRequest_cycleId_fkey',
        'PaymentReceiptOutbox_paymentId_fkey'
      )
    `;
    const byName = new Map(constraints.map(row => [row.conname, row]));
    for (const name of [
      'MembershipCycle_memberId_gymId_fkey', 'Payment_memberId_gymId_fkey',
      'Payment_cycleId_gymId_memberId_fkey', 'Message_memberId_gymId_fkey',
      'ReminderDispatch_memberId_gymId_fkey', 'ReminderDispatch_cycleId_gymId_memberId_fkey',
      'RenewalRequest_memberId_gymId_fkey', 'RenewalRequest_cycleId_gymId_memberId_fkey',
    ]) {
      assert.equal(byName.get(name)?.contype, 'f', `missing foreign key ${name}`);
    }
    for (const name of ['Payment_cycleId_fkey', 'ReminderDispatch_cycleId_fkey', 'RenewalRequest_cycleId_fkey']) {
      assert.equal(byName.get(name)?.confdeltype, 'n', `${name} must use ON DELETE SET NULL`);
    }
    assert.equal(byName.get('PaymentReceiptOutbox_paymentId_fkey')?.confdeltype, 'r');
    for (const name of [
      'Payment_cycleId_gymId_memberId_fkey',
      'ReminderDispatch_cycleId_gymId_memberId_fkey',
      'RenewalRequest_cycleId_gymId_memberId_fkey',
    ]) {
      assert.equal(byName.get(name)?.condeferrable, true, `${name} must remain deferrable`);
      assert.equal(byName.get(name)?.condeferred, true, `${name} must be initially deferred`);
    }
  });

  test('rejects invalid and cross-gym tenant relationships', async () => {
    // Member.gymId is an optional direct Gym FK, not a composite child FK.
    // Verify its direct FK rejection; dependent models below test tenant composites.
    const missingGym = `${prefix}_missing`;
    await assert.rejects(
      prisma.member.create({
        data: {
          id: `${prefix}_bad_member`, name: 'Bad member', phone: '9999999999', photo_url: 'phase1-test-photo',
          plan: 'test', status: 'active', start_date: '2026-01-01', expiry_date: '2027-01-01', pending_dues: 0,
          gymId: missingGym,
        },
      }),
      isPrismaCode('P2003'),
    );

    await createCycle(ids.cycleA, ids.gymA, ids.memberA);
    await createCycle(ids.cycleB, ids.gymB, ids.memberB);
    await assert.rejects(
      prisma.membershipCycle.create({
        data: {
          id: `${prefix}_bad_cycle`, gymId: ids.gymB, memberId: ids.memberA, cycleNumber: 9,
          planName: 'test', planDurationMonths: 1, planPrice: 1, startDate: '2026-01-01', expiryDate: '2026-02-01',
        },
      }),
      isPrismaCode('P2003'),
    );
    await assert.rejects(
      prisma.payment.create({
        data: {
          id: `${prefix}_bad_payment`, amount: 1, mode: 'cash', date: '2026-01-01', status: 'paid',
          gymId: ids.gymB, memberId: ids.memberA,
        },
      }),
      isPrismaCode('P2003'),
    );
    await assert.rejects(
      prisma.payment.create({
        data: {
          id: `${prefix}_bad_cycle_payment`, amount: 1, mode: 'cash', date: '2026-01-01', status: 'paid',
          gymId: ids.gymA, memberId: ids.memberA, cycleId: ids.cycleB,
        },
      }),
      isPrismaCode('P2003'),
    );
    await assert.rejects(
      prisma.message.create({
        data: { id: `${prefix}_bad_message`, type: 'test', status: 'QUEUED', sent_at: '2026-01-01', gymId: ids.gymB, memberId: ids.memberA },
      }),
      isPrismaCode('P2003'),
    );
    await assert.rejects(
      prisma.reminderDispatch.create({
        data: { id: `${prefix}_bad_dispatch`, gymId: ids.gymA, memberId: ids.memberA, cycleId: ids.cycleB, reminderType: 'test', logicalIntentKey: `${prefix}_bad_dispatch_intent` },
      }),
      isPrismaCode('P2003'),
    );
    await assert.rejects(
      prisma.renewalRequest.create({
        data: { id: `${prefix}_bad_renewal`, idempotencyKey: `${prefix}_bad_renewal_key`, gymId: ids.gymB, memberId: ids.memberA, payloadHash: 'x', responseBody: '{}' },
      }),
      isPrismaCode('P2003'),
    );
  });

  test('cycle deletion preserves history and nulls only nullable cycle references', async () => {
    await createCycle(ids.deleteCycle, ids.gymA, ids.memberA, 2);
    await createPayment(ids.deletePayment, ids.gymA, ids.memberA, ids.deleteCycle);
    await createRenewal(ids.deleteRenewal, ids.gymA, ids.memberA, ids.deleteCycle, `${prefix}_renewal_key`);
    await createDispatch(ids.deleteDispatch, ids.gymA, ids.memberA, ids.deleteCycle, `${prefix}_dispatch_intent`);

    const before = {
      payment: await prisma.payment.findUniqueOrThrow({ where: { id: ids.deletePayment } }),
      renewal: await prisma.renewalRequest.findUniqueOrThrow({ where: { id: ids.deleteRenewal } }),
      dispatch: await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: ids.deleteDispatch } }),
    };
    await prisma.$transaction(async tx => {
      await tx.membershipCycle.delete({ where: { id: ids.deleteCycle } });
    });

    const afterRows = {
      payment: await prisma.payment.findUniqueOrThrow({ where: { id: ids.deletePayment } }),
      renewal: await prisma.renewalRequest.findUniqueOrThrow({ where: { id: ids.deleteRenewal } }),
      dispatch: await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: ids.deleteDispatch } }),
    };
    assert.deepEqual(afterRows.payment, { ...before.payment, cycleId: null });
    assert.deepEqual(afterRows.renewal, { ...before.renewal, cycleId: null });
    assert.deepEqual(afterRows.dispatch, { ...before.dispatch, cycleId: null });
    assert.equal(await prisma.membershipCycle.findUnique({ where: { id: ids.deleteCycle } }), null);
    created.cycles.delete(ids.deleteCycle);
  });

  test('restricts Payment deletion while a receipt outbox references it', async () => {
    await createPayment(ids.restrictedPayment, ids.gymA, ids.memberA);
    await prisma.paymentReceiptOutbox.create({ data: { paymentId: ids.restrictedPayment } });
    await assert.rejects(prisma.payment.delete({ where: { id: ids.restrictedPayment } }), isPrismaCode('P2003'));
    assert.ok(await prisma.payment.findUnique({ where: { id: ids.restrictedPayment } }));
    assert.ok(await prisma.paymentReceiptOutbox.findUnique({ where: { paymentId: ids.restrictedPayment } }));
  });

  test('enforces receipt providerMessageId uniqueness and paymentId primary key', async () => {
    await createPayment(ids.receiptPaymentA, ids.gymA, ids.memberA);
    await createPayment(ids.receiptPaymentB, ids.gymA, ids.memberA);
    await prisma.paymentReceiptOutbox.create({ data: { paymentId: ids.receiptPaymentA, providerMessageId: `${prefix}_provider_id` } });
    await assert.rejects(
      prisma.paymentReceiptOutbox.create({ data: { paymentId: ids.receiptPaymentB, providerMessageId: `${prefix}_provider_id` } }),
      isPrismaCode('P2002'),
    );
    await assert.rejects(prisma.paymentReceiptOutbox.create({ data: { paymentId: ids.receiptPaymentA } }), isPrismaCode('P2002'));
  });

  test('uses the application lease store for fencing, heartbeat, and stale-owner-safe release', async () => {
    const competingClient = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    const storeA = prismaFencedJobLeaseStore(prisma);
    const storeB = prismaFencedJobLeaseStore(competingClient);
    const key = ids.jobKey;
    created.leaseKeys.add(key);
    const ownerA = `${prefix}_owner_a`;
    const ownerB = `${prefix}_owner_b`;
    try {
      const contenders = await Promise.all([
        storeA.acquire(key, ownerA, 60_000),
        storeB.acquire(key, ownerB, 60_000),
      ]);
      assert.equal(contenders.filter(fence => fence !== null).length, 1);
      assert.equal(contenders.filter(fence => fence === null).length, 1);
      const firstFence = contenders.find(fence => fence !== null)!;
      assert.equal(firstFence, 1n);
      const winningOwner = contenders[0] !== null ? ownerA : ownerB;
      const losingOwner = contenders[0] === null ? ownerA : ownerB;
      const winningStore = winningOwner === ownerA ? storeA : storeB;
      const losingStore = losingOwner === ownerA ? storeA : storeB;

      const firstLease = await prisma.automationJobLease.findUniqueOrThrow({ where: { key } });
      assert.equal(firstLease.token, winningOwner);
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(await winningStore.renew(key, winningOwner, firstFence, 60_000), true);
      const renewedLease = await prisma.automationJobLease.findUniqueOrThrow({ where: { key } });
      assert.ok(renewedLease.heartbeatAt.getTime() >= firstLease.heartbeatAt.getTime());
      assert.ok(renewedLease.leaseExpiresAt.getTime() > firstLease.leaseExpiresAt.getTime());

      await prisma.automationJobLease.update({ where: { key }, data: { leaseExpiresAt: new Date(Date.now() - 1) } });
      const recoveryOwner = `${prefix}_owner_recovery`;
      const secondFence = await storeB.acquire(key, recoveryOwner, 60_000);
      assert.equal(secondFence, firstFence + 1n);
      assert.equal(await losingStore.renew(key, losingOwner, firstFence, 60_000), false);
      assert.equal(await losingStore.release(key, losingOwner, firstFence), false);
      assert.equal(await winningStore.renew(key, winningOwner, firstFence, 60_000), false);
      assert.equal(await winningStore.release(key, winningOwner, firstFence), false);
      const afterStaleRelease = await prisma.automationJobLease.findUniqueOrThrow({ where: { key } });
      assert.equal(afterStaleRelease.token, recoveryOwner);
      assert.equal(afterStaleRelease.fence, secondFence);
      assert.equal(await storeA.release(key, recoveryOwner, secondFence!), true);
    } finally {
      await competingClient.$disconnect();
    }
  });

  test('job history marks an abandoned run failed when the actual history store recovers it', async () => {
    const jobKey = `${prefix}_recovery_job`;
    const stale = await prisma.automationJobRun.create({
      data: { jobKey, fence: 41n, status: 'RUNNING', startedAt: new Date(Date.now() - 10_000) },
    });
    created.jobRuns.add(stale.id);

    const history = prismaJobRunHistoryStore(prisma, 1_000);
    const recoveredRunId = await history.start(jobKey, 42n);
    created.jobRuns.add(recoveredRunId);
    const staleAfterRecovery = await prisma.automationJobRun.findUniqueOrThrow({ where: { id: stale.id } });
    assert.equal(staleAfterRecovery.status, 'FAILED');
    assert.equal(staleAfterRecovery.failureReason, 'Job lease expired before completion');
    await history.finish(stale.id, 'SUCCEEDED', { staleWorkerFinishedLate: true });
    const staleAfterLateFinish = await prisma.automationJobRun.findUniqueOrThrow({ where: { id: stale.id } });
    assert.equal(staleAfterLateFinish.status, 'FAILED', 'a stale worker cannot overwrite recovered run history');

    await history.finish(recoveredRunId, 'SUCCEEDED', { recovered: true });
    const recovered = await prisma.automationJobRun.findUniqueOrThrow({ where: { id: recoveredRunId } });
    assert.equal(recovered.status, 'SUCCEEDED');
    assert.deepEqual(recovered.summary, { recovered: true });
  });

  test('enforces unique AutomationJobRun jobKey and fence pairs', async () => {
    const first = await prisma.automationJobRun.create({ data: { jobKey: ids.jobKey, fence: 9001n, status: 'RUNNING' } });
    created.jobRuns.add(first.id);
    await assert.rejects(
      prisma.automationJobRun.create({ data: { jobKey: ids.jobKey, fence: 9001n, status: 'RUNNING' } }),
      isPrismaCode('P2002'),
    );
  });

  test('runs PostgreSQL service reservation flows for expiry, dues, receipt and reactivation without invoking providers', async () => {
    const now = new Date('2026-01-08T06:00:00.000Z'); // 2026-01-08 in Asia/Kolkata
    const expiryFixtures = [
      { memberId: ids.expiry7Member, cycleId: ids.expiry7Cycle, expiry: '2026-01-15', stage: '7-day' as const },
      { memberId: ids.expiry3Member, cycleId: ids.expiry3Cycle, expiry: '2026-01-11', stage: '3-day' as const },
      { memberId: ids.expiredMember, cycleId: ids.expiredCycle, expiry: '2026-01-07', stage: 'expired' as const },
    ];
    for (const fixture of expiryFixtures) {
      await createConsentMember(fixture.memberId, ids.gymA, fixture.expiry,
        fixture.stage === 'expired' ? 'Expired' : 'Active');
      await createCycle(fixture.cycleId, ids.gymA, fixture.memberId);
      await prisma.membershipCycle.update({ where: { id: fixture.cycleId }, data: { expiryDate: fixture.expiry } });
      const reservation = await reserveExpiryIntent(prisma, {
        gymId: ids.gymA, memberId: fixture.memberId, cycleId: fixture.cycleId,
        stage: fixture.stage, timeZone: 'Asia/Kolkata', now,
      });
      assert.equal(reservation.reserved, true, `${fixture.stage} service reservation should be eligible`);
      if (reservation.reserved) {
        created.dispatches.add(reservation.dispatchId);
        const duplicate = await reserveExpiryIntent(prisma, {
          gymId: ids.gymA, memberId: fixture.memberId, cycleId: fixture.cycleId,
          stage: fixture.stage, timeZone: 'Asia/Kolkata', now,
        });
        assert.equal(duplicate.reserved, false, `${fixture.stage} must not reserve a duplicate intent`);
      }
    }

    await createReminderConfig(ids.gymA, 'pending-dues');
    await createConsentMember(ids.duesMember, ids.gymA, '2027-01-01', 'Active', 400);
    await createCycle(ids.duesCycle, ids.gymA, ids.duesMember);
    await prisma.membershipCycle.update({ where: { id: ids.duesCycle }, data: {
      planPrice: 1000, amountPaid: 600, balanceDue: 400, reconciliationStatus: 'VERIFIED',
    } });
    const dues = await reservePendingDues(prisma, { gymId: ids.gymA, memberId: ids.duesMember, now });
    assert.equal(dues.reserved, true, 'reconciled pending dues should reserve a PostgreSQL dispatch');
    if (dues.reserved) {
      created.dispatches.add(dues.dispatchId);
      const duplicateDues = await reservePendingDues(prisma, { gymId: ids.gymA, memberId: ids.duesMember, now });
      assert.equal(duplicateDues.reserved, false, 'pending dues must not reserve a duplicate within cooldown');
    }

    await createPayment(ids.serviceReceiptPayment, ids.gymA, ids.memberA);
    await prisma.$transaction(tx => enqueuePaymentReceiptOutbox(tx, ids.serviceReceiptPayment, ids.gymA));
    await prisma.$transaction(tx => enqueuePaymentReceiptOutbox(tx, ids.serviceReceiptPayment, ids.gymA));
    const receipt = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: ids.serviceReceiptPayment } });
    assert.equal(receipt.status, 'PENDING');
    assert.equal(receipt.attemptCount, 0);
    assert.equal(await prisma.paymentReceiptOutbox.count({ where: { paymentId: ids.serviceReceiptPayment } }), 1,
      'receipt service enqueue must be idempotent');

    await createReminderConfig(ids.gymA, 'reactivation');
    await createConsentMember(ids.reactivationMember, ids.gymA, '2026-01-01', 'Expired');
    await createCycle(ids.reactivationCycle, ids.gymA, ids.reactivationMember);
    await prisma.membershipCycle.update({ where: { id: ids.reactivationCycle }, data: {
      expiryDate: '2026-01-01', status: 'EXPIRED',
    } });
    const preview = await processReactivationForCycle({
      prisma, gymId: ids.gymA, cycleId: ids.reactivationCycle, asOfDate: '2026-02-15', dryRun: true,
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.wouldDispatch, true);
    assert.equal(await prisma.reminderDispatch.count({ where: { cycleId: ids.reactivationCycle } }), 0,
      'reactivation dry run must not reserve a dispatch or invoke a provider');
  });

  test('persists synthetic accepted, rejected and unknown reminder results with the shared production helper', async () => {
    const now = new Date('2026-01-08T06:00:00.000Z');
    const memberId = `${prefix}_persist_member`;
    const cycleId = `${prefix}_persist_cycle`;
    await createConsentMember(memberId, ids.gymA, '2026-01-15');
    await createCycle(cycleId, ids.gymA, memberId, 1);
    await prisma.membershipCycle.update({ where: { id: cycleId }, data: { expiryDate: '2026-01-15' } });
    await createReminderConfig(ids.gymA, '7-day');

    async function createSubmittingDispatch(
      tag: string, reminderType: string, linkedCycleId: string | null = null, targetMemberId = memberId,
      logicalIntentKey = `${prefix}_${tag}_intent`,
    ) {
      const messageId = `${prefix}_${tag}_message`;
      await prisma.message.create({ data: {
        id: messageId, gymId: ids.gymA, memberId: targetMemberId, type: reminderType,
        status: 'QUEUED', channel: 'WHATSAPP', provider: 'meta', providerStatus: 'pending',
        templateName: reminderType === '7-day' ? 'gym_expiry_7_day_reminder' : `phase1_${tag}`,
        sent_at: now.toISOString(),
      } });
      created.messages.add(messageId);
      const dispatchId = `${prefix}_${tag}_dispatch`;
      await prisma.reminderDispatch.create({ data: {
        id: dispatchId, gymId: ids.gymA, memberId: targetMemberId, cycleId: linkedCycleId,
        reminderType, logicalIntentKey, templateName: `phase1_${tag}`,
        status: 'QUEUED', provider: 'meta', providerStatus: 'submitting',
        attemptCount: 1, maxAttempts: 3, messageId, lastAttemptAt: now,
        leaseExpiresAt: new Date(now.getTime() + 60_000),
      } });
      created.dispatches.add(dispatchId);
      return { messageId, dispatchId, memberId: targetMemberId };
    }

    const acceptedStages = ['7-day', '3-day', 'expired', 'pending-dues'];
    for (const stage of acceptedStages) {
      const linkedCycleId = stage === '7-day' ? cycleId : null;
      const { messageId, dispatchId } = await createSubmittingDispatch(`persist_${stage}`, stage, linkedCycleId);
      const providerResult = { ok: true as const, providerMessageId: `${prefix}_provider_${stage}`, providerStatus: 'accepted' };
      const messageResult = await persistMessageProviderResult(prisma, {
        messageId, gymId: ids.gymA, memberId, result: providerResult,
      });
      assert.equal(messageResult.ok, true);
      const dispatchResult = await persistReminderDispatchProviderResult(prisma, {
        dispatchId, gymId: ids.gymA, memberId, attemptCount: 1, now,
        attempted: true, result: providerResult, messageId, messagePersisted: messageResult.ok,
      });
      assert.equal(dispatchResult, 'sent', `${stage} accepted result should be persisted`);
      const message = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
      const dispatch = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: dispatchId } });
      assert.equal(message.status, 'SENT');
      assert.equal(message.providerMessageId, providerResult.providerMessageId);
      assert.equal(dispatch.status, 'SENT');
      assert.equal(dispatch.providerMessageId, providerResult.providerMessageId);
      assert.equal(dispatch.messageId, messageId);
      const duplicateMessageResult = await persistMessageProviderResult(prisma, {
        messageId, gymId: ids.gymA, memberId, result: providerResult,
      });
      assert.equal(duplicateMessageResult.ok, true, `${stage} duplicate result processing is idempotent`);
    }

    const duplicate = await reserveExpiryIntent(prisma, {
      gymId: ids.gymA, memberId, cycleId, stage: '7-day', timeZone: 'Asia/Kolkata', now,
    });
    assert.equal(duplicate.reserved, false, 'accepted linked message prevents a duplicate expiry intent');

    const staleRows = await createSubmittingDispatch('stale_message_state', '3-day');
    await prisma.message.update({ where: { id: staleRows.messageId }, data: {
      status: 'DELIVERED', providerStatus: 'delivered', providerMessageId: `${prefix}_newer_message_id`,
    } });
    const staleMessageResult = await persistMessageProviderResult(prisma, {
      messageId: staleRows.messageId, gymId: ids.gymA, memberId,
      result: { ok: true, providerMessageId: `${prefix}_late_message_id` },
    });
    assert.equal(staleMessageResult.ok, false);
    const newerMessage = await prisma.message.findUniqueOrThrow({ where: { id: staleRows.messageId } });
    assert.equal(newerMessage.status, 'DELIVERED');
    assert.equal(newerMessage.providerMessageId, `${prefix}_newer_message_id`);
    assert.equal((await persistMessageProviderResult(prisma, {
      messageId: staleRows.messageId, gymId: ids.gymB, memberId,
      result: { ok: true, providerMessageId: `${prefix}_wrong_gym_id` },
    })).ok, false);
    assert.equal((await persistMessageProviderResult(prisma, {
      messageId: staleRows.messageId, gymId: ids.gymA, memberId: ids.memberB,
      result: { ok: true, providerMessageId: `${prefix}_wrong_member_id` },
    })).ok, false);

    const noIdRows = await createSubmittingDispatch('accepted_without_id', '3-day');
    const noIdResult = { ok: true as const, providerMessageId: '   ', providerStatus: 'accepted' };
    await persistMessageProviderResult(prisma, {
      messageId: noIdRows.messageId, gymId: ids.gymA, memberId, result: noIdResult,
    });
    assert.equal(await persistReminderDispatchProviderResult(prisma, {
      ...noIdRows, gymId: ids.gymA, memberId, attemptCount: 1, now,
      attempted: true, result: noIdResult, messagePersisted: false,
    }), 'unresolved');
    const noIdDispatch = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: noIdRows.dispatchId } });
    assert.equal(noIdDispatch.status, 'QUEUED');
    assert.equal(noIdDispatch.providerStatus, 'unknown_outcome');
    assert.equal(noIdDispatch.providerMessageId, null);

    const retryMemberId = `${prefix}_retry_member`;
    const retryCycleId = `${prefix}_retry_cycle`;
    await createConsentMember(retryMemberId, ids.gymA, '2026-01-15');
    await createCycle(retryCycleId, ids.gymA, retryMemberId, 1);
    await prisma.membershipCycle.update({ where: { id: retryCycleId }, data: { expiryDate: '2026-01-15' } });
    const rejectedRows = await createSubmittingDispatch(
      'retryable_rejection', '7-day', retryCycleId, retryMemberId, `EXPIRY_7D:${retryCycleId}`,
    );
    const retryableResult = { ok: false as const, outcome: 'rejected' as const, retryable: true, failureReason: 'controlled rejection' };
    await persistMessageProviderResult(prisma, {
      messageId: rejectedRows.messageId, gymId: ids.gymA, memberId: rejectedRows.memberId, result: retryableResult,
    });
    assert.equal(await persistReminderDispatchProviderResult(prisma, {
      ...rejectedRows, gymId: ids.gymA, attemptCount: 1, now,
      attempted: true, result: retryableResult, messagePersisted: false,
    }), 'failed');
    const retryableDispatch = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: rejectedRows.dispatchId } });
    assert.equal(retryableDispatch.status, 'FAILED');
    assert.equal(retryableDispatch.providerStatus, 'retryable_failure');
    assert.ok(retryableDispatch.nextAttemptAt);
    const claimedRetry = await reserveExpiryIntent(prisma, {
      gymId: ids.gymA, memberId: retryMemberId, cycleId: retryCycleId, stage: '7-day',
      timeZone: 'Asia/Kolkata', now: new Date(now.getTime() + 120_000),
    });
    assert.equal(claimedRetry.reserved, true, 'only the explicit retryable rejection is eligible for a delayed retry');
    if (claimedRetry.reserved) assert.equal(claimedRetry.attemptCount, 2);
    const atLimit = await prisma.reminderDispatch.updateMany({
      where: { id: rejectedRows.dispatchId },
      data: { status: 'FAILED', providerStatus: 'retryable_failure', attemptCount: 3, nextAttemptAt: null },
    });
    assert.equal(atLimit.count, 1);
    const blockedRetry = await reserveExpiryIntent(prisma, {
      gymId: ids.gymA, memberId: retryMemberId, cycleId: retryCycleId, stage: '7-day',
      timeZone: 'Asia/Kolkata', now: new Date(now.getTime() + 120_000),
    });
    assert.equal(blockedRetry.reserved, false, 'retry limits remain enforced');

    const unknownRows = await createSubmittingDispatch('ambiguous', 'pending-dues');
    const unknownResult = { ok: false as const, outcome: 'unknown' as const, retryable: false, failureReason: 'controlled timeout' };
    await persistMessageProviderResult(prisma, {
      messageId: unknownRows.messageId, gymId: ids.gymA, memberId, result: unknownResult,
    });
    assert.equal(await persistReminderDispatchProviderResult(prisma, {
      ...unknownRows, gymId: ids.gymA, memberId, attemptCount: 1, now,
      attempted: true, result: unknownResult, messagePersisted: false,
    }), 'unresolved');
    const unknownDispatch = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: unknownRows.dispatchId } });
    assert.equal(unknownDispatch.status, 'QUEUED');
    assert.equal(unknownDispatch.providerStatus, 'unknown_outcome');
    const wrongGym = await persistReminderDispatchProviderResult(prisma, {
      ...unknownRows, gymId: ids.gymB, memberId, attemptCount: 1, now,
      attempted: true, result: { ok: true, providerMessageId: `${prefix}_stale_provider_id` },
    });
    assert.equal(wrongGym, 'unresolved', 'dispatch persistence is scoped to the current tenant');
    assert.equal((await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: unknownRows.dispatchId } })).providerStatus,
      'unknown_outcome');
  });

  test('persists payment receipt results transactionally and recovers only the scoped expired attempt', async () => {
    const now = new Date();
    async function createReceiptAttempt(tag: string) {
      const paymentId = `${prefix}_${tag}_payment`;
      await createPayment(paymentId, ids.gymA, ids.memberA);
      await prisma.paymentReceiptOutbox.create({ data: {
        paymentId, status: 'PROCESSING', attemptCount: 1, maxAttempts: 3,
        claimedAt: now, leaseExpiresAt: new Date(now.getTime() + 60_000),
      } });
      const messageId = `PAYMENT_RECEIPT_${paymentId}`;
      await prisma.message.create({ data: {
        id: messageId, gymId: ids.gymA, memberId: ids.memberA, type: 'Payment Receipt',
        status: 'QUEUED', channel: 'WHATSAPP', provider: 'meta', providerStatus: 'submitting',
        templateName: 'gym_payment_received_receipt', sent_at: now.toISOString(),
      } });
      created.messages.add(messageId);
      return { paymentId, messageId };
    }
    async function persistReceipt(rows: { paymentId: string; messageId: string }, result: {
      ok: true; providerMessageId?: string; providerStatus?: string;
    } | { ok: false; outcome?: 'rejected' | 'unknown'; retryable?: boolean; failureReason?: string }) {
      return prisma.$transaction(tx => persistPaymentReceiptProviderResult(tx, {
        ...rows, gymId: ids.gymA, memberId: ids.memberA,
        attemptCount: 1, maxAttempts: 3, result, now,
      }));
    }

    const acceptedRows = await createReceiptAttempt('receipt_accepted');
    assert.equal(await persistReceipt(acceptedRows, {
      ok: true, providerMessageId: `${prefix}_receipt_provider_id`, providerStatus: 'accepted',
    }), 'sent');
    const restarted = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    try {
      const [acceptedOutbox, acceptedMessage] = await Promise.all([
        restarted.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: acceptedRows.paymentId } }),
        restarted.message.findUniqueOrThrow({ where: { id: acceptedRows.messageId } }),
      ]);
      assert.equal(acceptedOutbox.status, 'SENT');
      assert.equal(acceptedMessage.status, 'SENT');
      assert.equal(acceptedOutbox.providerMessageId, acceptedMessage.providerMessageId);
      assert.equal(await markExpiredPaymentReceiptAttemptsUnknown(restarted, {
        now: new Date(now.getTime() + 120_000), paymentId: acceptedRows.paymentId,
      }), 0, 'accepted receipts are not recovered or resent');
    } finally {
      await restarted.$disconnect();
    }

    const noIdRows = await createReceiptAttempt('receipt_no_id');
    assert.equal(await persistReceipt(noIdRows, { ok: true, providerMessageId: ' ' }), 'unknown');
    const unknownRows = await createReceiptAttempt('receipt_unknown');
    assert.equal(await persistReceipt(unknownRows, {
      ok: false, outcome: 'unknown', retryable: false, failureReason: 'controlled timeout',
    }), 'unknown');
    const rejectedRows = await createReceiptAttempt('receipt_rejected');
    assert.equal(await persistReceipt(rejectedRows, {
      ok: false, outcome: 'rejected', retryable: true, failureReason: 'controlled rejection',
    }), 'retryable_failure');
    const exhaustedRows = await createReceiptAttempt('receipt_exhausted');
    await prisma.paymentReceiptOutbox.update({ where: { paymentId: exhaustedRows.paymentId }, data: { attemptCount: 3 } });
    assert.equal(await prisma.$transaction(tx => persistPaymentReceiptProviderResult(tx, {
      ...exhaustedRows, gymId: ids.gymA, memberId: ids.memberA, attemptCount: 3, maxAttempts: 3,
      result: { ok: false, outcome: 'rejected', retryable: true, failureReason: 'at retry limit' }, now,
    })), 'failed');
    const permanentRows = await createReceiptAttempt('receipt_permanent_rejection');
    assert.equal(await persistReceipt(permanentRows, {
      ok: false, outcome: 'rejected', retryable: false, failureReason: 'controlled permanent rejection',
    }), 'failed');
    const permanentOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: permanentRows.paymentId } });
    assert.equal(permanentOutbox.status, 'FAILED');
    assert.equal(permanentOutbox.providerStatus, 'failed');
    assert.equal(permanentOutbox.nextAttemptAt, null);
    assert.deepEqual(await claimRetryablePaymentReceiptAttempt(prisma, {
      paymentId: permanentRows.paymentId, gymId: ids.gymA, attemptCount: permanentOutbox.attemptCount,
      maxAttempts: permanentOutbox.maxAttempts, now: new Date(now.getTime() + 120_000),
    }), { claimed: false }, 'permanent provider rejection cannot be claimed for retry');
    assert.deepEqual(await claimRetryablePaymentReceiptAttempt(prisma, {
      paymentId: permanentRows.paymentId, gymId: ids.gymB, attemptCount: permanentOutbox.attemptCount,
      maxAttempts: permanentOutbox.maxAttempts, now: new Date(now.getTime() + 120_000),
    }), { claimed: false }, 'receipt retry claim is tenant scoped');
    const permanentAfterClaims = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: permanentRows.paymentId } });
    assert.equal(permanentAfterClaims.status, 'FAILED');
    assert.equal(permanentAfterClaims.providerStatus, 'failed');
    assert.equal(permanentAfterClaims.attemptCount, permanentOutbox.attemptCount);

    const retryClaimRows = await createReceiptAttempt('receipt_retry_claim');
    assert.equal(await persistReceipt(retryClaimRows, {
      ok: false, outcome: 'rejected', retryable: true, failureReason: 'controlled retryable rejection',
    }), 'retryable_failure');
    const retryClaimed = await claimRetryablePaymentReceiptAttempt(prisma, {
      paymentId: retryClaimRows.paymentId, gymId: ids.gymA, attemptCount: 1, maxAttempts: 3,
      now: new Date(now.getTime() + 120_000),
    });
    assert.deepEqual(retryClaimed, { claimed: true, attemptCount: 2 });
    const retryClaimedOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: retryClaimRows.paymentId } });
    assert.equal(retryClaimedOutbox.status, 'PROCESSING');
    assert.equal(retryClaimedOutbox.attemptCount, 2);

    const rollbackRows = await createReceiptAttempt('receipt_rollback');
    await assert.rejects(prisma.$transaction(async tx => {
      await persistPaymentReceiptProviderResult(tx, {
        ...rollbackRows, gymId: ids.gymA, memberId: ids.memberA, attemptCount: 1, maxAttempts: 3,
        result: { ok: true, providerMessageId: `${prefix}_rolled_back_provider_id` }, now,
      });
      throw new Error('controlled transaction rollback');
    }), /controlled transaction rollback/);
    const [rolledBackOutbox, rolledBackMessage] = await Promise.all([
      prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: rollbackRows.paymentId } }),
      prisma.message.findUniqueOrThrow({ where: { id: rollbackRows.messageId } }),
    ]);
    assert.equal(rolledBackOutbox.status, 'PROCESSING');
    assert.equal(rolledBackMessage.status, 'QUEUED');

    const staleRows = await createReceiptAttempt('receipt_expired_lease');
    await prisma.paymentReceiptOutbox.update({ where: { paymentId: staleRows.paymentId }, data: {
      leaseExpiresAt: new Date(now.getTime() - 1),
    } });
    const freshClient = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    try {
      assert.equal(await markExpiredPaymentReceiptAttemptsUnknown(freshClient, {
        now, paymentId: staleRows.paymentId,
      }), 1);
      const recovered = await freshClient.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: staleRows.paymentId } });
      assert.equal(recovered.status, 'UNKNOWN');
      assert.equal(recovered.providerStatus, 'unknown_outcome');
      const recoveredMessage = await freshClient.message.findUniqueOrThrow({ where: { id: staleRows.messageId } });
      assert.equal(recoveredMessage.status, 'QUEUED');
      assert.equal(recoveredMessage.providerStatus, 'unknown_outcome');
      assert.equal(await markExpiredPaymentReceiptAttemptsUnknown(freshClient, {
        now: new Date(now.getTime() + 120_000), paymentId: staleRows.paymentId,
      }), 0, 'unknown receipt recovery is terminal until operator reconciliation');
    } finally {
      await freshClient.$disconnect();
    }

    const mismatchedRecoveryPaymentId = `${prefix}_receipt_recovery_wrong_tenant_payment`;
    await createPayment(mismatchedRecoveryPaymentId, ids.gymA, ids.memberA);
    await prisma.paymentReceiptOutbox.create({ data: {
      paymentId: mismatchedRecoveryPaymentId, status: 'PROCESSING', attemptCount: 1, maxAttempts: 3,
      claimedAt: now, leaseExpiresAt: new Date(now.getTime() - 1),
    } });
    const mismatchedMessageId = `PAYMENT_RECEIPT_${mismatchedRecoveryPaymentId}`;
    await prisma.message.create({ data: {
      id: mismatchedMessageId, gymId: ids.gymB, memberId: ids.memberB, type: 'Payment Receipt',
      status: 'QUEUED', channel: 'WHATSAPP', provider: 'meta', providerStatus: 'pending',
      templateName: 'gym_payment_received_receipt', sent_at: now.toISOString(),
    } });
    created.messages.add(mismatchedMessageId);
    await assert.rejects(markExpiredPaymentReceiptAttemptsUnknown(prisma, {
      now, paymentId: mismatchedRecoveryPaymentId,
    }), /tenant does not match/);
    const mismatchedOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({
      where: { paymentId: mismatchedRecoveryPaymentId },
    });
    assert.equal(mismatchedOutbox.status, 'PROCESSING', 'tenant mismatch rolls back the outbox transition');
    assert.equal(mismatchedOutbox.providerStatus, null);

    const crossTenantRows = await createReceiptAttempt('receipt_cross_tenant');
    await assert.rejects(prisma.$transaction(tx => persistPaymentReceiptProviderResult(tx, {
      ...crossTenantRows, gymId: ids.gymB, memberId: ids.memberA, attemptCount: 1, maxAttempts: 3,
      result: { ok: true, providerMessageId: `${prefix}_cross_tenant_provider_id` }, now,
    })));
    assert.equal((await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: crossTenantRows.paymentId } })).status,
      'PROCESSING', 'cross-tenant receipt persistence rolls back both rows');
  });

  test('persists reactivation synthetic results and rejects stale tenant-scoped updates', async () => {
    const now = new Date();
    const memberId = ids.memberA;
    async function createReactivationRows(tag: string) {
      const messageId = `${prefix}_${tag}_message`;
      const dispatchId = `${prefix}_${tag}_dispatch`;
      await prisma.message.create({ data: {
        id: messageId, gymId: ids.gymA, memberId, type: 'Reactivation', status: 'QUEUED',
        providerStatus: 'submitting', channel: 'WHATSAPP', provider: 'meta',
        templateName: 'gym_member_reactivation', sent_at: now.toISOString(),
      } });
      created.messages.add(messageId);
      await prisma.reminderDispatch.create({ data: {
        id: dispatchId, gymId: ids.gymA, memberId, cycleId: null, reminderType: 'reactivation',
        templateName: 'gym_member_reactivation', logicalIntentKey: `${prefix}_${tag}_intent`,
        status: 'QUEUED', providerStatus: 'submitting', messageId, attemptCount: 1, maxAttempts: 3,
      } });
      created.dispatches.add(dispatchId);
      return { messageId, dispatchId };
    }
    const accepted = await createReactivationRows('reactivation_accepted');
    assert.equal((await persistReactivationProviderResult(prisma, {
      ...accepted, gymId: ids.gymA, memberId, now,
      result: { ok: true, providerMessageId: `${prefix}_reactivation_provider_id`, providerStatus: 'accepted' },
    })).outcome, 'sent');
    const acceptedDispatch = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: accepted.dispatchId } });
    assert.equal(acceptedDispatch.status, 'SENT');

    const unknown = await createReactivationRows('reactivation_unknown');
    assert.equal((await persistReactivationProviderResult(prisma, {
      ...unknown, gymId: ids.gymA, memberId, now,
      result: { ok: false, outcome: 'unknown', retryable: false, failureReason: 'controlled exception' },
    })).outcome, 'unknown');
    const wrongTenant = await persistReactivationProviderResult(prisma, {
      ...unknown, gymId: ids.gymB, memberId, now,
      result: { ok: true, providerMessageId: `${prefix}_stale_reactivation_id` },
    });
    assert.equal(wrongTenant.outcome, 'stale');
    assert.equal((await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: unknown.dispatchId } })).providerStatus,
      'unknown_outcome');

    const rollback = await createReactivationRows('reactivation_second_update_rollback');
    await prisma.reminderDispatch.update({ where: { id: rollback.dispatchId }, data: { reconciliationStatus: 'RECONCILED' } });
    const rolledBack = await persistReactivationProviderResult(prisma, {
      ...rollback, gymId: ids.gymA, memberId, now,
      result: { ok: true, providerMessageId: `${prefix}_reactivation_rollback_provider_id` },
    });
    assert.equal(rolledBack.outcome, 'stale');
    const [rollbackMessage, rollbackDispatch] = await Promise.all([
      prisma.message.findUniqueOrThrow({ where: { id: rollback.messageId } }),
      prisma.reminderDispatch.findUniqueOrThrow({ where: { id: rollback.dispatchId } }),
    ]);
    assert.equal(rollbackMessage.status, 'QUEUED', 'message update rolls back when dispatch conditional update fails');
    assert.equal(rollbackMessage.providerStatus, 'submitting');
    assert.equal(rollbackDispatch.status, 'QUEUED');
    assert.equal(rollbackDispatch.providerStatus, 'submitting');
  });

  test('atomically reserves and links reactivation messages; rolls back and prevents duplicate concurrent reservations', async () => {
    const memberId = `${prefix}_atomic_reactivation_member`;
    const cycleId = `${prefix}_atomic_reactivation_cycle`;
    await createMember(memberId, ids.gymA);
    await createCycle(cycleId, ids.gymA, memberId);
    const now = new Date();

    const rollbackIntent = `${prefix}_reactivation_rollback_intent`;
    let rolledBackDispatchId = '';
    let rolledBackMessageId = '';
    await assert.rejects(prisma.$transaction(async tx => {
      const reservation = await reserveReactivationAttemptInTransaction(tx, {
        gymId: ids.gymA, memberId, cycleId, intentKey: rollbackIntent, now,
      });
      assert.equal(reservation.reserved, true);
      if (reservation.reserved) {
        rolledBackDispatchId = reservation.dispatchId;
        rolledBackMessageId = reservation.messageId;
      }
      throw new Error('controlled reactivation reservation rollback');
    }), /controlled reactivation reservation rollback/);
    assert.ok(rolledBackDispatchId && rolledBackMessageId);
    assert.equal(await prisma.reminderDispatch.count({ where: { id: rolledBackDispatchId } }), 0);
    assert.equal(await prisma.message.count({ where: { id: rolledBackMessageId } }), 0);

    const clientA = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    const clientB = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    try {
      const input = { gymId: ids.gymA, memberId, cycleId, intentKey: `${prefix}_reactivation_concurrent_intent`, now };
      const results = await Promise.all([
        reserveReactivationAttempt(clientA, input),
        reserveReactivationAttempt(clientB, input),
      ]);
      const winners = results.filter(result => result.reserved);
      assert.equal(winners.length, 1, 'one independent PostgreSQL client owns the intent');
      assert.equal(results.filter(result => !result.reserved).length, 1);
      const winner = winners[0];
      if (!winner?.reserved) throw new Error('expected a reservation winner');
      created.dispatches.add(winner.dispatchId);
      created.messages.add(winner.messageId);
      const [dispatch, message] = await Promise.all([
        prisma.reminderDispatch.findUniqueOrThrow({ where: { id: winner.dispatchId } }),
        prisma.message.findUniqueOrThrow({ where: { id: winner.messageId } }),
      ]);
      assert.equal(dispatch.messageId, message.id);
      assert.equal(dispatch.gymId, ids.gymA);
      assert.equal(dispatch.memberId, memberId);
      assert.equal(dispatch.cycleId, cycleId);
      assert.equal(dispatch.providerStatus, 'submitting');
      assert.equal(message.gymId, ids.gymA);
      assert.equal(message.memberId, memberId);
      assert.equal(await prisma.reminderDispatch.count({ where: { logicalIntentKey: input.intentKey } }), 1);
      assert.equal(await prisma.message.count({ where: { gymId: ids.gymA, memberId, templateName: 'gym_member_reactivation' } }), 1);
    } finally {
      await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
    }
  });

  test('receipt tenant ownership guard rejects wrong-gym and wrong-member PostgreSQL Message rows', async () => {
    const sameGymOtherMember = `${prefix}_receipt_other_member`;
    await createMember(sameGymOtherMember, ids.gymA);
    const cases = [
      { tag: 'wrong_gym', paymentId: `${prefix}_receipt_wrong_gym_payment`, messageGymId: ids.gymB, messageMemberId: ids.memberB },
      { tag: 'wrong_member', paymentId: `${prefix}_receipt_wrong_member_payment`, messageGymId: ids.gymA, messageMemberId: sameGymOtherMember },
    ];
    for (const item of cases) {
      await createPayment(item.paymentId, ids.gymA, ids.memberA);
      const messageId = `PAYMENT_RECEIPT_${item.paymentId}`;
      await prisma.message.create({ data: {
        id: messageId, gymId: item.messageGymId, memberId: item.messageMemberId,
        type: 'Payment Receipt', status: 'QUEUED', channel: 'WHATSAPP', provider: 'meta',
        providerStatus: 'pending', templateName: 'gym_payment_received_receipt', sent_at: new Date().toISOString(),
      } });
      created.messages.add(messageId);
      const [payment, message] = await Promise.all([
        prisma.payment.findUniqueOrThrow({ where: { id: item.paymentId }, select: { gymId: true, memberId: true } }),
        prisma.message.findUniqueOrThrow({ where: { id: messageId }, select: { gymId: true, memberId: true } }),
      ]);
      assert.equal(receiptMessageTenantMatchesPayment(message, payment.gymId, payment.memberId), false, item.tag);
    }
  });

  test('independent PostgreSQL clients allow only one accepted dispatch completion', async () => {
    const now = new Date();
    const messageId = `${prefix}_concurrent_result_message`;
    const dispatchId = `${prefix}_concurrent_result_dispatch`;
    await prisma.message.create({ data: {
      id: messageId, gymId: ids.gymA, memberId: ids.memberA, type: '3-day', status: 'QUEUED',
      providerStatus: 'submitting', channel: 'WHATSAPP', provider: 'meta',
      templateName: 'gym_expiry_3_day_reminder', sent_at: now.toISOString(),
    } });
    created.messages.add(messageId);
    await prisma.reminderDispatch.create({ data: {
      id: dispatchId, gymId: ids.gymA, memberId: ids.memberA, reminderType: '3-day',
      logicalIntentKey: `${prefix}_concurrent_result_intent`, status: 'QUEUED',
      providerStatus: 'submitting', attemptCount: 1, maxAttempts: 3, messageId,
    } });
    created.dispatches.add(dispatchId);
    const clientA = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    const clientB = new PrismaClient({ datasources: { db: { url: phase1Url } } });
    try {
      const result = { ok: true, providerMessageId: `${prefix}_concurrent_provider_id`, providerStatus: 'accepted' };
      const completions = await Promise.all([clientA, clientB].map(client =>
        persistReminderDispatchProviderResult(client, {
          dispatchId, gymId: ids.gymA, memberId: ids.memberA, attemptCount: 1,
          now, attempted: true, result, messageId, messagePersisted: true,
        })));
      assert.equal(completions.filter(value => value === 'sent').length, 1);
      assert.equal(completions.filter(value => value === 'unresolved').length, 1);
      const persisted = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: dispatchId } });
      assert.equal(persisted.status, 'SENT');
      assert.equal(persisted.providerMessageId, result.providerMessageId);
    } finally {
      await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
    }
  });
});
