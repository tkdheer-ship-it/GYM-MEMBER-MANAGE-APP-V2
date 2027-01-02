import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { composeMockMessaging } from './test-helpers/mockComposition';

function phase6DatabaseUrl(): string {
  const value = process.env.PHASE1_TEST_DATABASE_URL;
  if (!value) throw new Error('Set PHASE1_TEST_DATABASE_URL to the existing dedicated disposable PostgreSQL database.');
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('PHASE1_TEST_DATABASE_URL must be a valid PostgreSQL URL.'); }
  let username: string;
  try { username = decodeURIComponent(parsed.username); }
  catch { throw new Error('PHASE1_TEST_DATABASE_URL must contain a valid encoded database username.'); }
  const targetOverrideParameters = new Set([
    'host', 'hostaddr', 'port', 'dbname', 'database', 'user', 'username', 'service', 'servicefile', 'passfile',
  ]);
  const hasTargetOverride = Array.from(parsed.searchParams.keys())
    .some(parameter => targetOverrideParameters.has(parameter.toLowerCase()));
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || parsed.hostname !== '127.0.0.1' ||
      parsed.port !== '5434' || parsed.pathname !== '/gym_phase1_test' ||
      username !== 'phase1_test_user' || parsed.hash !== '' || hasTargetOverride) {
    throw new Error('Refusing to run: PHASE1_TEST_DATABASE_URL must target the existing dedicated local Phase 1 database.');
  }
  return value;
}

const databaseUrl = phase6DatabaseUrl();
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const configTypes = ['7-day', '3-day', 'expired', 'pending-dues', 'payment-receipt', 'reactivation'];
let scope = '';
let gymA = '';
let gymB = '';
const memberIds = new Set<string>();
const cycleIds = new Set<string>();
const paymentIds = new Set<string>();
const cursorKeys = new Set<string>();

const id = (suffix: string) => `${scope}_${suffix}`;

async function createGym(gymId: string, suffix: string) {
  await prisma.gym.create({ data: {
    id: gymId, name: `Phase 6 ${suffix}`, slug: `${scope}-${suffix}`, phone: '9876543211',
  } });
}

async function createMember(
  suffix: string,
  options: { gymId?: string; status?: string; expiry?: string; pendingDues?: number; withdrawn?: boolean;
    consented?: boolean; archived?: boolean; consentPhone?: string | null } = {},
) {
  const memberId = id(suffix);
  const ownerGym = options.gymId || gymA;
  await prisma.member.create({ data: {
    id: memberId, gymId: ownerGym, name: `Phase 6 ${suffix}`, phone: '9999999999',
    photo_url: 'phase6-test-fixture', plan: 'Phase 6 test plan', status: options.status || 'Active',
    start_date: '2026-01-01', expiry_date: options.expiry || '2027-01-01', pending_dues: options.pendingDues || 0,
    whatsappConsentStatus: options.consented === false ? 'UNKNOWN' : 'CONSENTED',
    whatsappConsentPhone: options.consentPhone === undefined ? '+919999999999' : options.consentPhone,
    ...(options.withdrawn ? { whatsappConsentWithdrawnAt: new Date() } : {}),
    ...(options.archived ? { archivedAt: new Date() } : {}),
  } });
  memberIds.add(memberId);
  return { id: memberId, gymId: ownerGym };
}

async function createCycle(
  suffix: string,
  member: { id: string; gymId: string },
  expiry: string,
  options: { status?: string; planPrice?: number; amountPaid?: number; balanceDue?: number } = {},
) {
  const cycleId = id(suffix);
  await prisma.membershipCycle.create({ data: {
    id: cycleId, gymId: member.gymId, memberId: member.id, cycleNumber: 1,
    planName: 'Phase 6 test plan', planDurationMonths: 12, planPrice: options.planPrice ?? 1200,
    amountPaid: options.amountPaid ?? 1200, balanceDue: options.balanceDue ?? 0,
    startDate: '2026-01-01', expiryDate: expiry, status: options.status || 'ACTIVE',
    reconciliationStatus: 'VERIFIED',
  } });
  cycleIds.add(cycleId);
  return cycleId;
}

async function createPayment(suffix: string, member: { id: string; gymId: string }) {
  const paymentId = id(suffix);
  await prisma.payment.create({ data: {
    id: paymentId, memberId: member.id, gymId: member.gymId, amount: 1200,
    mode: 'cash', date: '2026-01-08', status: 'Completed',
  } });
  paymentIds.add(paymentId);
  return paymentId;
}

async function createConsentConfiguredMember(suffix: string, expiry: string, stageStatus = 'Active') {
  const member = await createMember(suffix, { status: stageStatus, expiry });
  const cycleId = await createCycle(`${suffix}_cycle`, member, expiry,
    { status: stageStatus === 'Expired' ? 'EXPIRED' : 'ACTIVE' });
  return { member, cycleId };
}

async function cleanupOwnFixtures() {
  const gyms = [gymA, gymB].filter(Boolean);
  const members = [...memberIds];
  if (gyms.length && members.length) {
    const dispatchRows = await prisma.reminderDispatch.findMany({
      where: { gymId: { in: gyms }, memberId: { in: members } }, select: { id: true },
    });
    if (dispatchRows.length) await prisma.reminderDispatch.deleteMany({ where: { id: { in: dispatchRows.map(row => row.id) } } });
    const messageRows = await prisma.message.findMany({
      where: { gymId: { in: gyms }, memberId: { in: members } }, select: { id: true },
    });
    if (messageRows.length) await prisma.message.deleteMany({ where: { id: { in: messageRows.map(row => row.id) } } });
  }
  if (paymentIds.size) await prisma.paymentReceiptOutbox.deleteMany({ where: { paymentId: { in: [...paymentIds] } } });
  if (paymentIds.size) await prisma.payment.deleteMany({ where: { id: { in: [...paymentIds] } } });
  if (cycleIds.size) await prisma.membershipCycle.deleteMany({ where: { id: { in: [...cycleIds] } } });
  if (cursorKeys.size) await prisma.automationCursor.deleteMany({ where: { key: { in: [...cursorKeys] } } });
  if (gyms.length) await prisma.reminderConfig.deleteMany({ where: { gymId: { in: gyms } } });
  if (memberIds.size) await prisma.member.deleteMany({ where: { id: { in: [...memberIds] } } });
  if (gyms.length) await prisma.gym.deleteMany({ where: { id: { in: gyms } } });
  memberIds.clear(); cycleIds.clear(); paymentIds.clear(); cursorKeys.clear();
}

function expiryInput(memberId: string, cycleId: string, stage: '7-day' | '3-day' | 'expired') {
  return { gymId: gymA, memberId, cycleId, stage, timeZone: 'Asia/Kolkata', now: new Date('2026-01-08T06:00:00.000Z') };
}

function withTransactionFailure(client: PrismaClient): PrismaClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === '$transaction') {
        return (callback: (tx: any) => Promise<unknown>, ...args: any[]) => target.$transaction(async tx => {
          await callback(tx);
          throw new Error('phase6 controlled transaction rollback');
        }, ...args as any);
      }
      return Reflect.get(target, property, target);
    },
  }) as PrismaClient;
}

describe('Phase 6 PostgreSQL automation lifecycle', () => {
  before(async () => { await prisma.$connect(); });
  beforeEach(async () => {
    scope = `p6_${randomUUID().replaceAll('-', '')}`;
    gymA = id('gym_a'); gymB = id('gym_b');
    await createGym(gymA, 'a');
    await createGym(gymB, 'b');
    for (const gymId of [gymA, gymB]) {
      for (const type of configTypes) {
        await prisma.reminderConfig.create({ data: {
          gymId, type, is_active: true, template_text: 'Phase 6 isolated PostgreSQL fixture',
        } });
      }
    }
  });
  afterEach(async () => { await cleanupOwnFixtures(); });
  after(async () => { await prisma.$disconnect(); });

  test('scheduler selects and completes 7-day, 3-day, expired, and dues lifecycles in PostgreSQL', async () => {
    const seven = await createConsentConfiguredMember('seven', '2026-01-15');
    const three = await createConsentConfiguredMember('three', '2026-01-11');
    const expired = await createConsentConfiguredMember('expired', '2026-01-07', 'Expired');
    const duesMember = await createMember('dues', { pendingDues: 400 });
    const duesCycleId = await createCycle('dues_cycle', duesMember, '2027-01-01',
      { planPrice: 1000, amountPaid: 600, balanceDue: 400 });
    cursorKeys.add(`member-notifications:expiry:${gymA}`);
    cursorKeys.add(`member-notifications:debtors:${gymA}`);

    const composition = composeMockMessaging(prisma,
      ...['mock-seven', 'mock-three', 'mock-expired', 'mock-dues'].map(providerMessageId =>
        ({ ok: true as const, provider: 'meta' as const, providerMessageId, providerStatus: 'accepted' })));
    const now = new Date('2026-01-08T06:00:00.000Z');
    const summary = await composition.runMemberNotifications(gymA, now, 'Asia/Kolkata');
    assert.equal(summary['7-day'].sent, 1);
    assert.equal(summary['3-day'].sent, 1);
    assert.equal(summary.expired.sent, 1);
    assert.equal(summary['pending-dues'].sent, 1);
    assert.equal(composition.transport.calls.length, 4);

    const expected = [
      { memberId: seven.member.id, stage: '7-day' }, { memberId: three.member.id, stage: '3-day' },
      { memberId: expired.member.id, stage: 'expired' }, { memberId: duesMember.id, stage: 'pending-dues' },
    ];
    for (const item of expected) {
      const dispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: item.memberId } });
      assert.equal(dispatch.status, 'SENT', `${item.stage} final dispatch status`);
      assert.ok(dispatch.providerMessageId);
      assert.ok(dispatch.messageId);
      const message = await prisma.message.findUniqueOrThrow({ where: { id: dispatch.messageId } });
      assert.equal(message.status, 'SENT');
      assert.equal(message.gymId, gymA);
      assert.equal(message.memberId, item.memberId);
      assert.equal(message.providerMessageId, dispatch.providerMessageId);
    }
    assert.equal(await prisma.membershipCycle.count({ where: { id: duesCycleId } }), 1);

    await composition.runMemberNotifications(gymA, now, 'Asia/Kolkata');
    assert.equal(composition.transport.calls.length, 4, 'a later scheduler pass must not send accepted intents twice');
    assert.equal(await prisma.reminderDispatch.count({ where: { gymId: gymA, memberId: { in: expected.map(row => row.memberId) } } }), 4);
  });

  test('expiry orchestration persists retryable rejection and quarantines an unknown result', async () => {
    const retry = await createConsentConfiguredMember('retry_expiry', '2026-01-15');
    const rejected = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'rejected', retryable: true, failureReason: 'controlled retryable rejection',
    });
    assert.equal((await rejected.executeExpiryReminder(expiryInput(retry.member.id, retry.cycleId, '7-day'))).outcome, 'failed');
    const retryDispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: retry.member.id } });
    assert.equal(retryDispatch.status, 'FAILED');
    assert.equal(retryDispatch.providerStatus, 'retryable_failure');
    await prisma.reminderDispatch.update({ where: { id: retryDispatch.id }, data: { nextAttemptAt: new Date(0) } });
    const accepted = composeMockMessaging(prisma, { ok: true, provider: 'meta', providerMessageId: 'p6_retry_accepted', providerStatus: 'accepted' });
    assert.equal((await accepted.executeExpiryReminder(expiryInput(retry.member.id, retry.cycleId, '7-day'))).outcome, 'sent');
    const retried = await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: retryDispatch.id } });
    assert.equal(retried.status, 'SENT');
    assert.equal(retried.attemptCount, 2);

    const uncertain = await createConsentConfiguredMember('unknown_expiry', '2026-01-11');
    const unknown = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'unknown', retryable: false, failureReason: 'controlled timeout',
    });
    assert.equal((await unknown.executeExpiryReminder(expiryInput(uncertain.member.id, uncertain.cycleId, '3-day'))).outcome, 'unresolved');
    assert.equal((await unknown.executeExpiryReminder(expiryInput(uncertain.member.id, uncertain.cycleId, '3-day'))).outcome, 'skipped');
    assert.equal(unknown.transport.calls.length, 1);
    const unknownDispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: uncertain.member.id } });
    assert.equal(unknownDispatch.status, 'QUEUED');
    assert.equal(unknownDispatch.providerStatus, 'unknown_outcome');
  });

  test('ineligible and cross-gym recipients never reach the mock transport in any automation path', async () => {
    const expiryWithdrawn = await createConsentConfiguredMember('expiry_withdrawn', '2026-01-15');
    await prisma.member.update({ where: { id: expiryWithdrawn.member.id }, data: { whatsappConsentWithdrawnAt: new Date() } });
    const expiryMismatch = await createConsentConfiguredMember('expiry_mismatch', '2026-01-11');
    await prisma.member.update({ where: { id: expiryMismatch.member.id }, data: { whatsappConsentPhone: '+919111111111' } });
    const expiredWrongGym = await createConsentConfiguredMember('expired_wrong_gym', '2026-01-07', 'Expired');

    const duesWithdrawn = await createMember('dues_withdrawn', { pendingDues: 300 });
    await prisma.member.update({ where: { id: duesWithdrawn.id }, data: { whatsappConsentWithdrawnAt: new Date() } });
    await createCycle('dues_withdrawn_cycle', duesWithdrawn, '2027-01-01', { planPrice: 1000, amountPaid: 700, balanceDue: 300 });
    const duesMismatch = await createMember('dues_mismatch', { pendingDues: 300, consentPhone: '+919111111111' });
    await createCycle('dues_mismatch_cycle', duesMismatch, '2027-01-01', { planPrice: 1000, amountPaid: 700, balanceDue: 300 });

    const receiptWithdrawn = await createMember('receipt_withdrawn');
    await prisma.member.update({ where: { id: receiptWithdrawn.id }, data: { whatsappConsentWithdrawnAt: new Date() } });
    const withdrawnPayment = await createPayment('receipt_withdrawn_payment', receiptWithdrawn);
    const validReceiptMember = await createMember('receipt_wrong_gym');
    const wrongGymPayment = await createPayment('receipt_wrong_gym_payment', validReceiptMember);

    const reactivationWithdrawn = await createConsentConfiguredMember('reactivation_withdrawn', '2026-01-01', 'Expired');
    await prisma.member.update({ where: { id: reactivationWithdrawn.member.id }, data: { whatsappConsentWithdrawnAt: new Date() } });
    const reactivationMismatch = await createMember('reactivation_mismatch', { status: 'Expired', expiry: '2026-01-01', consentPhone: '+919111111111' });
    const mismatchCycle = await createCycle('reactivation_mismatch_cycle', reactivationMismatch, '2026-01-01', { status: 'EXPIRED' });

    const composition = composeMockMessaging(prisma, ...Array.from({ length: 12 }, (_, index) => ({
      ok: true as const, provider: 'meta' as const, providerMessageId: `p6_should_not_send_${index}`, providerStatus: 'accepted',
    })));
    assert.equal((await composition.executeExpiryReminder(expiryInput(expiryWithdrawn.member.id, expiryWithdrawn.cycleId, '7-day'))).outcome, 'skipped');
    assert.equal((await composition.executeExpiryReminder(expiryInput(expiryMismatch.member.id, expiryMismatch.cycleId, '3-day'))).outcome, 'skipped');
    assert.equal((await composition.executeExpiryReminder({ ...expiryInput(expiredWrongGym.member.id, expiredWrongGym.cycleId, 'expired'), gymId: gymB })).outcome, 'skipped');
    assert.equal((await composition.executePendingDuesReminder({ gymId: gymA, memberId: duesWithdrawn.id, now: new Date() })).outcome, 'skipped');
    assert.equal((await composition.executePendingDuesReminder({ gymId: gymA, memberId: duesMismatch.id, now: new Date() })).outcome, 'skipped');
    assert.equal((await composition.dispatchPaymentReceipt(withdrawnPayment, gymA)).skipped, true);
    assert.equal((await composition.dispatchPaymentReceipt(wrongGymPayment, gymB)).skipped, true);
    assert.equal((await composition.processReactivation(reactivationWithdrawn.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal((await composition.processReactivation(mismatchCycle, gymA, '2026-02-15')).skipped, true);
    assert.equal((await composition.processReactivation(expiredWrongGym.cycleId, gymB, '2026-02-15')).skipped, true);
    assert.equal(composition.transport.calls.length, 0);
    assert.equal(await prisma.reminderDispatch.count({ where: { gymId: { in: [gymA, gymB] }, memberId: { in: [...memberIds] } } }), 0);
  });

  test('missing consent, archived recipients, and wrong-gym dues are rejected before transport', async () => {
    const noConsent7 = await createConsentConfiguredMember('no_consent_7', '2026-01-15');
    await prisma.member.update({ where: { id: noConsent7.member.id }, data: { whatsappConsentStatus: 'UNKNOWN' } });
    const archived3 = await createConsentConfiguredMember('archived_3', '2026-01-11');
    await prisma.member.update({ where: { id: archived3.member.id }, data: { archivedAt: new Date() } });
    const noConsentExpired = await createConsentConfiguredMember('no_consent_expired', '2026-01-07', 'Expired');
    await prisma.member.update({ where: { id: noConsentExpired.member.id }, data: { whatsappConsentStatus: 'UNKNOWN' } });

    const noConsentDues = await createMember('no_consent_dues', { pendingDues: 200 });
    await prisma.member.update({ where: { id: noConsentDues.id }, data: { whatsappConsentStatus: 'UNKNOWN' } });
    await createCycle('no_consent_dues_cycle', noConsentDues, '2027-01-01',
      { planPrice: 1000, amountPaid: 800, balanceDue: 200 });
    const archivedDues = await createMember('archived_dues', { pendingDues: 200 });
    await prisma.member.update({ where: { id: archivedDues.id }, data: { archivedAt: new Date() } });
    await createCycle('archived_dues_cycle', archivedDues, '2027-01-01',
      { planPrice: 1000, amountPaid: 800, balanceDue: 200 });

    const noConsentReceipt = await createMember('no_consent_receipt');
    await prisma.member.update({ where: { id: noConsentReceipt.id }, data: { whatsappConsentStatus: 'UNKNOWN' } });
    const noConsentPayment = await createPayment('no_consent_payment', noConsentReceipt);
    const archivedReceipt = await createMember('archived_receipt');
    await prisma.member.update({ where: { id: archivedReceipt.id }, data: { archivedAt: new Date() } });
    const archivedPayment = await createPayment('archived_payment', archivedReceipt);

    const noConsentReactivation = await createConsentConfiguredMember('no_consent_reactivation', '2026-01-01', 'Expired');
    await prisma.member.update({ where: { id: noConsentReactivation.member.id }, data: { whatsappConsentStatus: 'UNKNOWN' } });
    const archivedReactivation = await createConsentConfiguredMember('archived_reactivation', '2026-01-01', 'Expired');
    await prisma.member.update({ where: { id: archivedReactivation.member.id }, data: { archivedAt: new Date() } });

    const composition = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_ineligible_should_not_send', providerStatus: 'accepted',
    });
    const now = new Date('2026-01-08T06:00:00.000Z');
    for (const [fixture, stage] of [[noConsent7, '7-day'], [archived3, '3-day'],
      [noConsentExpired, 'expired']] as const) {
      assert.equal((await composition.executeExpiryReminder(expiryInput(fixture.member.id, fixture.cycleId, stage))).outcome, 'skipped');
    }
    assert.equal((await composition.executePendingDuesReminder({ gymId: gymA, memberId: noConsentDues.id, now })).outcome, 'skipped');
    assert.equal((await composition.executePendingDuesReminder({ gymId: gymA, memberId: archivedDues.id, now })).outcome, 'skipped');
    assert.equal((await composition.executePendingDuesReminder({ gymId: gymB, memberId: noConsentDues.id, now })).outcome, 'skipped');
    assert.equal((await composition.dispatchPaymentReceipt(noConsentPayment, gymA)).skipped, true);
    assert.equal((await composition.dispatchPaymentReceipt(archivedPayment, gymA)).skipped, true);
    assert.equal((await composition.processReactivation(noConsentReactivation.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal((await composition.processReactivation(archivedReactivation.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal(composition.transport.calls.length, 0);
    assert.equal(await prisma.reminderDispatch.count({ where: { gymId: { in: [gymA, gymB] }, memberId: { in: [...memberIds] } } }), 0);
    assert.equal(await prisma.paymentReceiptOutbox.count({ where: { paymentId: { in: [noConsentPayment, archivedPayment] } } }), 0);
  });

  test('receipt dispatch persists acceptance, bounded retry, UNKNOWN, duplicate prevention, and rollback recovery', async () => {
    const acceptedMember = await createMember('receipt_accepted');
    const acceptedPayment = await createPayment('receipt_accepted_payment', acceptedMember);
    const acceptedComposition = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_receipt_accepted', providerStatus: 'accepted',
    });
    assert.equal((await acceptedComposition.dispatchPaymentReceipt(acceptedPayment, gymA)).ok, true);
    assert.equal((await acceptedComposition.dispatchPaymentReceipt(acceptedPayment, gymA)).skipped, true);
    assert.equal(acceptedComposition.transport.calls.length, 1);
    const acceptedOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: acceptedPayment } });
    assert.equal(acceptedOutbox.status, 'SENT');
    assert.equal(acceptedOutbox.providerMessageId, 'p6_receipt_accepted');

    const retryMember = await createMember('receipt_retry');
    const retryPayment = await createPayment('receipt_retry_payment', retryMember);
    const rejectComposition = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'rejected', retryable: true, failureReason: 'controlled retryable receipt rejection',
    });
    assert.equal((await rejectComposition.dispatchPaymentReceipt(retryPayment, gymA)).ok, false);
    const rejectedOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: retryPayment } });
    assert.equal(rejectedOutbox.status, 'FAILED');
    assert.equal(rejectedOutbox.providerStatus, 'retryable_failure');
    await prisma.paymentReceiptOutbox.update({ where: { paymentId: retryPayment }, data: { nextAttemptAt: new Date(0) } });
    const retryComposition = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_receipt_retry', providerStatus: 'accepted',
    });
    assert.equal((await retryComposition.dispatchPaymentReceipt(retryPayment, gymA)).ok, true);
    const retriedOutbox = await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: retryPayment } });
    assert.equal(retriedOutbox.status, 'SENT');
    assert.equal(retriedOutbox.attemptCount, 2);

    const unknownMember = await createMember('receipt_unknown');
    const unknownPayment = await createPayment('receipt_unknown_payment', unknownMember);
    const unknownComposition = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'unknown', retryable: false, failureReason: 'controlled receipt timeout',
    });
    assert.equal((await unknownComposition.dispatchPaymentReceipt(unknownPayment, gymA)).ok, false);
    assert.equal((await unknownComposition.dispatchPaymentReceipt(unknownPayment, gymA)).skipped, true);
    assert.equal(unknownComposition.transport.calls.length, 1);
    assert.equal((await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: unknownPayment } })).status, 'UNKNOWN');

    const rollbackMember = await createMember('receipt_rollback');
    const rollbackPayment = await createPayment('receipt_rollback_payment', rollbackMember);
    const rollbackComposition = composeMockMessaging(withTransactionFailure(prisma), {
      ok: true, provider: 'meta', providerMessageId: 'p6_receipt_rolled_back', providerStatus: 'accepted',
    });
    assert.equal((await rollbackComposition.dispatchPaymentReceipt(rollbackPayment, gymA)).ok, false);
    assert.equal(rollbackComposition.transport.calls.length, 1);
    const rollbackMessageId = `PAYMENT_RECEIPT_${rollbackPayment}`;
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: rollbackMessageId } })).status, 'QUEUED');
    await prisma.paymentReceiptOutbox.update({ where: { paymentId: rollbackPayment }, data: { leaseExpiresAt: new Date(0) } });
    const recoveryComposition = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_must_not_resend', providerStatus: 'accepted',
    });
    assert.equal((await recoveryComposition.dispatchPaymentReceipt(rollbackPayment, gymA)).skipped, true);
    assert.equal(recoveryComposition.transport.calls.length, 0);
    assert.equal((await prisma.paymentReceiptOutbox.findUniqueOrThrow({ where: { paymentId: rollbackPayment } })).status, 'UNKNOWN');
  });

  test('reactivation orchestration persists accepted/rejected/unknown results, atomic rollback, and stale protection', async () => {
    const accepted = await createConsentConfiguredMember('reactivation_accepted', '2026-01-01', 'Expired');
    const acceptedComposition = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_reactivation_accepted', providerStatus: 'accepted',
    });
    assert.equal((await acceptedComposition.processReactivation(accepted.cycleId, gymA, '2026-02-15')).ok, true);
    assert.equal((await acceptedComposition.processReactivation(accepted.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal(acceptedComposition.transport.calls.length, 1);
    let dispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: accepted.member.id } });
    assert.equal(dispatch.status, 'SENT');
    assert.ok(dispatch.messageId);
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: dispatch.messageId } })).status, 'SENT');

    const retry = await createConsentConfiguredMember('reactivation_retry', '2026-01-01', 'Expired');
    const rejectComposition = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'rejected', retryable: true, failureReason: 'controlled retryable reactivation rejection',
    });
    assert.equal((await rejectComposition.processReactivation(retry.cycleId, gymA, '2026-02-15')).ok, false);
    dispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: retry.member.id } });
    assert.equal(dispatch.status, 'FAILED');
    assert.equal(dispatch.providerStatus, 'retryable_failure');
    await prisma.reminderDispatch.update({ where: { id: dispatch.id }, data: { nextAttemptAt: new Date(0) } });
    const retryAccepted = composeMockMessaging(prisma, {
      ok: true, provider: 'meta', providerMessageId: 'p6_reactivation_retry', providerStatus: 'accepted',
    });
    assert.equal((await retryAccepted.processReactivation(retry.cycleId, gymA, '2026-02-15')).ok, true);
    assert.equal((await prisma.reminderDispatch.findUniqueOrThrow({ where: { id: dispatch.id } })).attemptCount, 2);

    const unknown = await createConsentConfiguredMember('reactivation_unknown', '2026-01-01', 'Expired');
    const unknownComposition = composeMockMessaging(prisma, {
      ok: false, provider: 'meta', outcome: 'unknown', retryable: false, failureReason: 'controlled timeout',
    });
    assert.equal((await unknownComposition.processReactivation(unknown.cycleId, gymA, '2026-02-15')).providerStatus, 'unknown_outcome');
    assert.equal((await unknownComposition.processReactivation(unknown.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal(unknownComposition.transport.calls.length, 1);

    const rollback = await createConsentConfiguredMember('reactivation_rollback', '2026-01-01', 'Expired');
    const rollbackComposition = composeMockMessaging(withTransactionFailure(prisma), {
      ok: true, provider: 'meta', providerMessageId: 'p6_reactivation_rollback', providerStatus: 'accepted',
    });
    await assert.rejects(rollbackComposition.processReactivation(rollback.cycleId, gymA, '2026-02-15'), /controlled transaction rollback/);
    assert.equal(rollbackComposition.transport.calls.length, 0, 'reservation rollback happens before transport invocation');
    assert.equal(await prisma.reminderDispatch.count({ where: { gymId: gymA, cycleId: rollback.cycleId } }), 0);
    assert.equal(await prisma.message.count({ where: { gymId: gymA, memberId: rollback.member.id } }), 0);

    const stale = await createConsentConfiguredMember('reactivation_stale', '2026-01-01', 'Expired');
    let transactionCount = 0;
    const staleClient = new Proxy(prisma, {
      get(target, property) {
        if (property === '$transaction') return async (callback: (tx: any) => Promise<unknown>, ...args: any[]) => {
          transactionCount++;
          if (transactionCount === 2) {
            await target.reminderDispatch.updateMany({
              where: { gymId: gymA, memberId: stale.member.id, cycleId: stale.cycleId },
              data: { reconciliationStatus: 'RECONCILED' },
            });
          }
          return target.$transaction(callback as any, ...args as any);
        };
        return Reflect.get(target, property, target);
      },
    }) as PrismaClient;
    const staleComposition = composeMockMessaging(staleClient, {
      ok: true, provider: 'meta', providerMessageId: 'p6_stale_result', providerStatus: 'accepted',
    });
    assert.equal((await staleComposition.processReactivation(stale.cycleId, gymA, '2026-02-15')).skipped, true);
    assert.equal(staleComposition.transport.calls.length, 1);
    dispatch = await prisma.reminderDispatch.findFirstOrThrow({ where: { gymId: gymA, memberId: stale.member.id } });
    assert.equal(dispatch.reconciliationStatus, 'RECONCILED');
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: dispatch.messageId! } })).status, 'QUEUED');
  });

  test('independent PostgreSQL clients allow only one worker to dispatch each automation intent', async () => {
    const clientA = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const clientB = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await Promise.all([clientA.$connect(), clientB.$connect()]);
    try {
      const now = new Date('2026-01-08T06:00:00.000Z');
      const fixtures = [] as Array<{ stage: '7-day' | '3-day' | 'expired'; member: { id: string; gymId: string }; cycleId: string }>;
      for (const [stage, expiry, status] of [
        ['7-day', '2026-01-15', 'Active'], ['3-day', '2026-01-11', 'Active'], ['expired', '2026-01-07', 'Expired'],
      ] as const) {
        const member = await createMember(`concurrent_${stage}`, { expiry, status });
        const cycleId = await createCycle(`concurrent_${stage}_cycle`, member, expiry,
          { status: status === 'Expired' ? 'EXPIRED' : 'ACTIVE' });
        fixtures.push({ stage, member, cycleId });
      }
      const duesMember = await createMember('concurrent_dues', { pendingDues: 250 });
      const duesCycle = await createCycle('concurrent_dues_cycle', duesMember, '2027-01-01',
        { planPrice: 1000, amountPaid: 750, balanceDue: 250 });
      const receiptMember = await createMember('concurrent_receipt');
      const receiptPayment = await createPayment('concurrent_receipt_payment', receiptMember);
      const reactivation = await createConsentConfiguredMember('concurrent_reactivation', '2026-01-01', 'Expired');

      const pairs = fixtures.map(fixture => {
        const a = composeMockMessaging(clientA, { ok: true, provider: 'meta', providerMessageId: `p6_a_${fixture.stage}`, providerStatus: 'accepted' });
        const b = composeMockMessaging(clientB, { ok: true, provider: 'meta', providerMessageId: `p6_b_${fixture.stage}`, providerStatus: 'accepted' });
        const input = expiryInput(fixture.member.id, fixture.cycleId, fixture.stage);
        return {
          stage: fixture.stage,
          a,
          b,
          run: () => Promise.all([a.executeExpiryReminder(input), b.executeExpiryReminder(input)]),
        };
      });
      const duesA = composeMockMessaging(clientA, { ok: true, provider: 'meta', providerMessageId: 'p6_dues_a', providerStatus: 'accepted' });
      const duesB = composeMockMessaging(clientB, { ok: true, provider: 'meta', providerMessageId: 'p6_dues_b', providerStatus: 'accepted' });
      const receiptA = composeMockMessaging(clientA, { ok: true, provider: 'meta', providerMessageId: 'p6_receipt_a', providerStatus: 'accepted' });
      const receiptB = composeMockMessaging(clientB, { ok: true, provider: 'meta', providerMessageId: 'p6_receipt_b', providerStatus: 'accepted' });
      const reactA = composeMockMessaging(clientA, { ok: true, provider: 'meta', providerMessageId: 'p6_react_a', providerStatus: 'accepted' });
      const reactB = composeMockMessaging(clientB, { ok: true, provider: 'meta', providerMessageId: 'p6_react_b', providerStatus: 'accepted' });

      for (const pair of pairs) {
        const results = await pair.run();
        const invocations = pair.a.transport.calls.length + pair.b.transport.calls.length;
        assert.equal(invocations, 1, `${pair.stage}: expected one provider invocation; outcomes=${results.map(result => result.outcome).join(',')}`);
        assert.equal(results.filter(result => result.outcome === 'sent').length, 1,
          `${pair.stage}: expected exactly one worker to persist the accepted result`);
      }
      await Promise.all([
        duesA.executePendingDuesReminder({ gymId: gymA, memberId: duesMember.id, now }),
        duesB.executePendingDuesReminder({ gymId: gymA, memberId: duesMember.id, now }),
      ]);
      assert.equal(duesA.transport.calls.length + duesB.transport.calls.length, 1);
      await Promise.all([
        receiptA.dispatchPaymentReceipt(receiptPayment, gymA), receiptB.dispatchPaymentReceipt(receiptPayment, gymA),
      ]);
      assert.equal(receiptA.transport.calls.length + receiptB.transport.calls.length, 1);
      await Promise.all([
        reactA.processReactivation(reactivation.cycleId, gymA, '2026-02-15'),
        reactB.processReactivation(reactivation.cycleId, gymA, '2026-02-15'),
      ]);
      assert.equal(reactA.transport.calls.length + reactB.transport.calls.length, 1);
      assert.equal(await prisma.reminderDispatch.count({ where: { gymId: gymA, memberId: duesMember.id } }), 1);
      assert.equal(await prisma.paymentReceiptOutbox.count({ where: { paymentId: receiptPayment } }), 1);
      assert.equal(await prisma.reminderDispatch.count({ where: { gymId: gymA, cycleId: reactivation.cycleId } }), 1);
    } finally {
      await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
    }
  });
});
