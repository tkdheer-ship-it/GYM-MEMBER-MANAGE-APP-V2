import test from 'node:test';
import assert from 'node:assert/strict';
import { executeExpiryReminder, type ExpiryExecutionInput } from '../server/services/messaging/expiryDispatcher';
import { executePendingDuesReminder } from '../server/services/messaging/pendingDuesDispatcher';
import { productionProviderTransport } from '../server/services/messaging/providerTransport';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from '../server/services/messaging/liveSendGate';
import { composeMockMessaging } from './test-helpers/mockComposition';

const input: ExpiryExecutionInput = {
  gymId: 'g', memberId: 'm', cycleId: 'c', stage: '7-day',
  timeZone: 'Asia/Kolkata', now: new Date('2026-01-08T06:00:00Z')
};

function store(options: { stage?: ExpiryExecutionInput['stage']; failDispatchUpdate?: boolean } = {}) {
  const stage = options.stage || '7-day';
  const expiry = stage === '7-day' ? '2026-01-15' : stage === '3-day' ? '2026-01-11' : '2026-01-07';
  const member = { id: 'm', gymId: 'g', name: 'Member', phone: '9876543210', status: 'Active',
    archivedAt: null, expiry_date: expiry, pending_dues: 400, plan: 'Monthly', whatsappConsentStatus: 'CONSENTED',
    whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null };
  const cycle = { id: 'c', memberId: 'm', cycleNumber: 1, expiryDate: expiry, planName: 'Monthly', planPrice: 1000, amountPaid: 600, balanceDue: 400, reconciliationStatus: 'VERIFIED', member };
  const messages: any[] = [];
  const dispatches: any[] = [];
  const db: any = {
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    gym: { findUnique: async () => ({ name: 'Gym', phone: '9876543211', status: 'active' }) },
    member: { findFirst: async () => member, findMany: async () => [member] },
    membershipCycle: { findFirst: async () => cycle, findMany: async () => [cycle] },
    message: {
      findMany: async ({ where }: any) => messages.filter(m =>
        !where.OR || where.OR.some((clause: any) => Object.entries(clause).every(([key, value]) => m[key] === value))
      ).map(m => ({ ...m, reminderDispatches: dispatches.filter(d => d.messageId === m.id)
        .map(d => ({ ...d, cycle: { memberId: 'm', gymId: 'g' } })) })),
      create: async ({ data }: any) => { const row = { id: 'msg' + (messages.length + 1), ...data }; messages.push(row); return row; },
      update: async ({ where, data }: any) => Object.assign(messages.find(m => m.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const row = messages.find(m => m.id === where.id && m.status === where.status && m.providerStatus === where.providerStatus);
        if (!row) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      }
    },
    reminderDispatch: {
      findMany: async ({ where }: any) => dispatches.filter(d => !where.reminderType || d.reminderType === where.reminderType),
      findUnique: async ({ where }: any) => dispatches.find(d => d.logicalIntentKey === where.logicalIntentKey) || null,
      create: async ({ data }: any) => {
        if (dispatches.some(d => d.logicalIntentKey === data.logicalIntentKey)) throw Object.assign(new Error(), { code: 'P2002' });
        const row = { id: 'd' + (dispatches.length + 1), ...data }; dispatches.push(row); return row;
      },
      update: async ({ where, data }: any) => {
        if (options.failDispatchUpdate) throw new Error('Mock persistence failure');
        return Object.assign(dispatches.find(d => d.id === where.id), data);
      },
      updateMany: async ({ where, data }: any) => {
        if (options.failDispatchUpdate && data.status === 'SENT') throw new Error('Mock persistence failure');
        const row = dispatches.find(d => d.id === where.id && d.gymId === where.gymId &&
          d.memberId === where.memberId && d.status === where.status &&
          d.providerStatus === where.providerStatus && d.attemptCount === where.attemptCount);
        if (!row) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      }
    }
  };
  let tail: Promise<unknown> = Promise.resolve();
  const cursorValues = new Map<string, string | null>();
  db.automationCursor = {
    findUnique: async ({ where }: any) => cursorValues.has(where.key) ? { value: cursorValues.get(where.key) } : null,
    create: async ({ data }: any) => {
      if (cursorValues.has(data.key)) throw Object.assign(new Error('Unique cursor'), { code: 'P2002' });
      cursorValues.set(data.key, data.value); return data;
    },
    updateMany: async ({ where, data }: any) => {
      if (!cursorValues.has(where.key)) return { count: 0 };
      const current = cursorValues.get(where.key);
      if (where.value !== undefined && current !== where.value) return { count: 0 };
      if (where.OR && !where.OR.some((clause: any) => clause.value === null ? current === null : current !== null && current < clause.value.lt)) return { count: 0 };
      cursorValues.set(where.key, data.value); return { count: 1 };
    },
  };
  db.$transaction = (fn: any) => {
    const result = tail.then(() => fn(db)); tail = result.catch(() => {}); return result;
  };
  return { db, messages, dispatches, member, cycle };
}

test('each expiry stage builds the expected template and records an accepted mock', async () => {
  for (const [stage, template, count] of [
    ['7-day', 'gym_expiry_7_day_reminder', 4],
    ['3-day', 'gym_expiry_3_day_reminder', 6],
    ['expired', 'gym_membership_expired_reminder', 5]
  ] as const) {
    const s = store({ stage });
    const composition = composeMockMessaging(s.db as any,
      { ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
    const result = await composition.executeExpiryReminder({ ...input, stage });
    assert.equal(result.outcome, 'sent');
    assert.equal(composition.transport.calls[0]?.templateName, template);
    assert.equal(composition.transport.calls[0]?.bodyParameters.length, count);
    assert.equal(s.messages[0].status, 'SENT');
    assert.equal(s.dispatches[0].providerMessageId, 'mock-id');
  }
});

test('concurrent evaluations submit only one mock notification', async () => {
  const s = store();
  const composition = composeMockMessaging(s.db as any,
    { ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
  const results = await Promise.all([composition.executeExpiryReminder(input), composition.executeExpiryReminder(input)]);
  assert.equal(composition.transport.calls.length, 1);
  assert.equal(results.filter(r => r.outcome === 'sent').length, 1);
});

test('unknown provider result leaves an unresolved reservation without automatic resend', async () => {
  const s = store();
  const composition = composeMockMessaging(s.db as any,
    { ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'Mock timeout' });
  assert.equal((await composition.executeExpiryReminder(input)).outcome, 'unresolved');
  assert.equal(s.dispatches[0].providerStatus, 'unknown_outcome');
  assert.equal((await composition.executeExpiryReminder(input)).outcome, 'skipped');
  assert.equal(composition.transport.calls.length, 1);
});

test('dispatch persistence failure after acceptance does not resend', async () => {
  const s = store({ failDispatchUpdate: true });
  const composition = composeMockMessaging(s.db as any,
    { ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
  assert.equal((await composition.executeExpiryReminder(input)).outcome, 'unresolved');
  assert.equal((await composition.executeExpiryReminder(input)).outcome, 'skipped');
  assert.equal(composition.transport.calls.length, 1);
});

test('disabled live sending skips expiry and dues before reserving intents', async (t) => {
  if (isWhatsAppLiveSendEnabled() && isWhatsAppSharedProviderEnabled()) {
    t.skip('Both live gates are enabled in this process; no production transport call is safe.');
    return;
  }
  const expiry = store();
  const expiryResult = await executeExpiryReminder(expiry.db, input, productionProviderTransport);
  assert.equal(expiryResult.outcome, 'skipped');
  assert.equal(expiry.dispatches.length, 0);

  const dues = store();
  const duesResult = await executePendingDuesReminder(
    dues.db, { gymId: 'g', memberId: 'm', now: input.now }, productionProviderTransport
  );
  assert.equal(duesResult.outcome, 'skipped');
  assert.equal(dues.dispatches.length, 0);
});


test('pending dues uses reconciled balances and suppresses repeat sends during cooldown', async () => {
  const s = store();
  const composition = composeMockMessaging(s.db as any,
    { ok: true, provider: 'meta', providerMessageId: 'mock-dues', providerStatus: 'accepted' });
  const args = { gymId: 'g', memberId: 'm', now: input.now };
  assert.equal((await composition.executePendingDuesReminder(args)).outcome, 'sent');
  assert.equal(s.dispatches[0].logicalIntentKey, 'PENDING_DUES:c:1');
  assert.equal((await composition.executePendingDuesReminder(args)).outcome, 'skipped');
  assert.equal(composition.transport.calls.length, 1);
});

test('unreconciled or paid dues do not reserve a notification', async () => {
  for (const mutate of [
    (s: ReturnType<typeof store>) => { s.member.pending_dues = 0; },
    (s: ReturnType<typeof store>) => { s.cycle.reconciliationStatus = 'MANUAL_REVIEW'; }
  ]) {
    const s = store(); mutate(s);
    const composition = composeMockMessaging(s.db as any,
      { ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'Unexpected invocation' });
    const result = await composition.executePendingDuesReminder({ gymId: 'g', memberId: 'm', now: input.now });
    assert.equal(result.outcome, 'skipped');
    assert.equal(composition.transport.calls.length, 0);
    assert.equal(s.dispatches.length, 0);
  }
});

test('expiry and dues reserve nothing for withdrawn or phone-mismatched consent', async () => {
  for (const mutate of [
    (member: any) => { member.whatsappConsentStatus = 'OPTED_OUT'; member.whatsappConsentWithdrawnAt = new Date(); },
    (member: any) => { member.whatsappConsentPhone = '+919123456789'; },
  ]) {
    const expiry = store(); mutate(expiry.member);
    const expiryComposition = composeMockMessaging(expiry.db as any,
      { ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'Consent blocked' });
    const expiryResult = await expiryComposition.executeExpiryReminder(input);
    assert.equal(expiryResult.outcome, 'skipped');
    assert.equal(expiry.dispatches.length, 0);
    assert.equal(expiryComposition.transport.calls.length, 0);

    const dues = store(); mutate(dues.member);
    const duesComposition = composeMockMessaging(dues.db as any,
      { ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'Consent blocked' });
    const duesResult = await duesComposition.executePendingDuesReminder({ gymId: 'g', memberId: 'm', now: input.now });
    assert.equal(duesResult.outcome, 'skipped');
    assert.equal(dues.dispatches.length, 0);
    assert.equal(duesComposition.transport.calls.length, 0);
  }
});


test('injected runner reports expiry and dues outcomes separately', async () => {
  const s = store();
  const composition = composeMockMessaging(s.db as any,
    { ok: true, provider: 'meta', providerMessageId: 'mock-1', providerStatus: 'accepted' },
    { ok: true, provider: 'meta', providerMessageId: 'mock-2', providerStatus: 'accepted' },
  );
  const summary = await composition.runMemberNotifications('g', input.now, input.timeZone);
  assert.equal(summary['7-day'].sent, 1);
  assert.equal(summary['pending-dues'].sent, 1);
  assert.equal(composition.transport.calls.length, 2);
});
