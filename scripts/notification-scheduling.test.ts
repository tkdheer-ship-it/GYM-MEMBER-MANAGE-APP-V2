import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarMonthKeyInZone } from '../src/utils/calendarDate';
import {
  calendarDateInZone, expiryStage, expiryIntentKey, expiryIntentBlocks,
  resolveCurrentExpiryCycle, overdueDisposition, recordOverdueReminder, messageCycleIdentity
} from '../server/services/messaging/notificationScheduling';

test('expiry windows include all approved boundaries and exclude other days', () => {
  const expiry = '2026-01-15';
  const cases = [
    ['2026-01-07', null], ['2026-01-08', '7-day'], ['2026-01-11', '7-day'],
    ['2026-01-12', '3-day'], ['2026-01-14', '3-day'], ['2026-01-15', null],
    ['2026-01-16', 'expired'], ['2026-01-18', 'expired'], ['2026-01-19', null]
  ] as const;
  for (const [today, stage] of cases) assert.equal(expiryStage(expiry, today), stage, today);
  assert.equal(expiryStage('2026-02-30', '2026-02-25'), null);
});

test('missed evaluations select only the current stage', () => {
  assert.equal(expiryStage('2026-01-15', '2026-01-10'), '7-day');
  assert.equal(expiryStage('2026-01-15', '2026-01-13'), '3-day');
  assert.equal(expiryStage('2026-01-15', '2026-01-17'), 'expired');
  assert.equal(expiryStage('2026-01-15', '2026-01-20'), null);
});

test('gym calendar dates respect timezone and daylight-saving changes', () => {
  const instant = new Date('2026-01-15T20:00:00Z');
  assert.equal(calendarDateInZone(instant, 'Asia/Kolkata'), '2026-01-16');
  assert.equal(calendarDateInZone(instant, 'America/New_York'), '2026-01-15');
  assert.equal(calendarDateInZone(new Date('2026-03-08T07:30:00Z'), 'America/New_York'), '2026-03-08');
  assert.throws(() => calendarDateInZone(instant, 'Invalid/Zone'), RangeError);
});

test('India business date remains consistent when UTC and India dates differ at midnight', () => {
  assert.equal(calendarDateInZone(new Date('2026-01-01T20:00:00.000Z'), 'UTC'), '2026-01-01');
  assert.equal(calendarDateInZone(new Date('2026-01-01T20:00:00.000Z'), 'Asia/Kolkata'), '2026-01-02');
  assert.equal(calendarDateInZone(new Date('2026-01-01T18:29:59.999Z'), 'Asia/Kolkata'), '2026-01-01');
  assert.equal(calendarDateInZone(new Date('2026-01-01T18:30:00.000Z'), 'Asia/Kolkata'), '2026-01-02');
});

test('Messages monthly statistics use the Asia/Kolkata month at the UTC month boundary', () => {
  assert.equal(calendarMonthKeyInZone(new Date('2026-12-31T19:00:00.000Z'), 'Asia/Kolkata'), '2027-01');
  assert.equal(calendarMonthKeyInZone(new Date('2027-01-31T18:29:59.000Z'), 'Asia/Kolkata'), '2027-01');
});

test('renewal uses only the latest matching cycle and distinct intent keys', () => {
  const cycles = [
    { id: 'old', cycleNumber: 1, expiryDate: '2026-01-15' },
    { id: 'new', cycleNumber: 2, expiryDate: '2026-02-15' }
  ];
  assert.equal(resolveCurrentExpiryCycle(cycles, '2026-01-15'), null);
  assert.equal(resolveCurrentExpiryCycle(cycles, '2026-02-15')?.id, 'new');
  assert.notEqual(expiryIntentKey('7-day', 'new'), expiryIntentKey('3-day', 'new'));
  assert.notEqual(expiryIntentKey('7-day', 'old'), expiryIntentKey('7-day', 'new'));
});

test('expiry intents block duplicates and uncertain outcomes; only bounded rejections retry', () => {
  for (const status of ['SENT', 'DELIVERED', 'QUEUED']) assert.equal(expiryIntentBlocks({ status }), true);
  assert.equal(expiryIntentBlocks({ status: 'FAILED', providerStatus: 'unknown_outcome' }), true);
  assert.equal(expiryIntentBlocks({ status: 'FAILED', providerStatus: 'retryable_failure', attemptCount: 2, maxAttempts: 3 }), false);
  assert.equal(expiryIntentBlocks({ status: 'FAILED', providerStatus: 'retryable_failure', attemptCount: 3, maxAttempts: 3 }), true);
  assert.equal(expiryIntentBlocks({ status: 'FAILED', providerStatus: 'retryable_failure', providerMessageId: 'mock' }), true);
});

const now = new Date('2026-01-15T12:00:00Z');
const history = (status: string, extras = {}) => ({
  status, createdAt: new Date('2026-01-15T11:00:00Z'), ...extras
});

test('overdue delivery cooldown counts sent and delivered, not recorded or failed', () => {
  for (const status of ['SENT', 'DELIVERED']) {
    assert.equal(overdueDisposition([history(status, { providerMessageId: 'mock' })], now).canRemind, false);
  }
  const recorded = overdueDisposition([history('Recorded / Not Sent')], now);
  assert.equal(recorded.canRemind, true);
  assert.equal(recorded.canRecord, false);
  assert.equal(overdueDisposition([history('FAILED')], now).failureNeedsReview, true);
  assert.equal(overdueDisposition([history('SENT', { providerStatus: 'test_mode' })], now).canRemind, true);
});

test('cooldown expires at 24 hours and uses send time rather than creation time', () => {
  assert.equal(overdueDisposition([history('SENT', { providerMessageId: 'mock', sent_at: '2026-01-14T12:00:00Z' })], now).canRemind, true);
  assert.equal(overdueDisposition([history('SENT', { providerMessageId: 'mock', sent_at: '2026-01-14T12:00:00.001Z' })], now).canRemind, false);
});

test('queued and unknown attempts hold indefinitely; failures have a separate retry limit', () => {
  const old = new Date('2025-01-01T00:00:00Z');
  assert.equal(overdueDisposition([history('QUEUED', { createdAt: old })], now).inFlight, true);
  assert.equal(overdueDisposition([history('FAILED', { providerStatus: 'unknown_outcome', createdAt: old })], now).inFlight, true);
  assert.equal(overdueDisposition([history('FAILED', { providerStatus: 'retryable_failure', retryCount: 2 })], now).retryLimitReached, true);
  assert.equal(overdueDisposition([history('FAILED', { providerStatus: 'retryable_failure', createdAt: old, retryCount: 2 })], now).canRemind, true);
});

test('serialized mocked recording prevents duplicate not-sent records', async () => {
  const records: any[] = [];
  const tx = { message: {
    findMany: async () => [...records],
    create: async ({ data }: any) => { records.push({ ...data, createdAt: now }); }
  } };
  // Model serializable execution. PostgreSQL conflict behavior needs integration testing.
  let tail: Promise<unknown> = Promise.resolve();
  const run = () => {
    const result = tail.then(() => recordOverdueReminder(tx as any, 'g1', 'm1', now));
    tail = result.catch(() => {});
    return result;
  };
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.status), ['recorded', 'skipped']);
  assert.equal(records.length, 1);
  assert.equal(overdueDisposition(records, now).canRemind, true);
});


test('overdue reporting separates verified, unresolved, retryable, recorded and terminal outcomes', () => {
  const result = overdueDisposition([
    history('SENT', { providerMessageId: 'mock' }),
    history('SENT'),
    history('FAILED', { providerStatus: 'retryable_failure', retryCount: 2 }),
    history('FAILED', { providerStatus: 'failed' }),
    history('Recorded / Not Sent')
  ], now);
  assert.equal(result.recentlySent, true);
  assert.equal(result.pendingReconciliation, true);
  assert.equal(result.retryableFailure, true);
  assert.equal(result.retryLimitReached, true);
  assert.equal(result.failureNeedsReview, true);
  assert.equal(result.recordedNotSent, true);
  assert.equal(result.canRemind, false);
  assert.equal(result.canRecord, false);
});

test('cycle identity requires consistent dispatch links and never infers from dates', () => {
  const link = { cycleId: 'old', memberId: 'm', gymId: 'g', cycle: { memberId: 'm', gymId: 'g' } };
  assert.equal(messageCycleIdentity([], 'm', 'g'), null);
  assert.equal(messageCycleIdentity([link], 'm', 'g'), 'old');
  assert.equal(messageCycleIdentity([link, { ...link, cycleId: 'new' }], 'm', 'g'), null);
  assert.equal(messageCycleIdentity([{ ...link, cycle: { memberId: 'other', gymId: 'g' } }], 'm', 'g'), null);
});


test('contradictory or pending provider outcomes are not counted as verified sends', () => {
  for (const providerStatus of ['pending', 'failed', 'rejected']) {
    const result = overdueDisposition([history('SENT', { providerMessageId: 'mock', providerStatus })], now);
    assert.equal(result.recentlySent, false);
    assert.equal(result.pendingReconciliation, true);
  }
});
