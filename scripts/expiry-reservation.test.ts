import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveExpiryIntent, type ExpiryReservationInput } from '../server/services/messaging/expiryReservation';

const input: ExpiryReservationInput = {
  gymId: 'g', memberId: 'm', cycleId: 'c2', stage: '7-day',
  timeZone: 'Asia/Kolkata', now: new Date('2026-01-07T20:00:00Z')
};

function store(initial?: any) {
  let row = initial ? { ...initial } : null;
  let latest = { id: 'c2', expiryDate: '2026-01-15' };
  let messages: any[] = [];
  const tx = {
    message: { findMany: async () => messages },
    member: { findFirst: async () => ({ archivedAt: null, status: 'Active', expiry_date: '2026-01-15',
      phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210',
      whatsappConsentWithdrawnAt: null }) },
    membershipCycle: { findFirst: async () => latest },
    reminderDispatch: {
      findUnique: async () => row,
      create: async ({ data }: any) => {
        if (row) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        row = { id: 'd', ...data, updatedAt: input.now, nextAttemptAt: null, providerMessageId: null };
        return { id: row.id };
      },
      updateMany: async ({ where, data }: any) => {
        if (!row || row.status !== where.status || row.providerStatus !== where.providerStatus ||
            row.providerMessageId || row.attemptCount >= where.attemptCount.lt ||
            (row.nextAttemptAt && row.nextAttemptAt > input.now)) return { count: 0 };
        row = { ...row, ...data, attemptCount: row.attemptCount + data.attemptCount.increment };
        return { count: 1 };
      }
    }
  };
  // Model serialized transactions. Real PostgreSQL conflict behavior needs integration testing.
  let tail: Promise<unknown> = Promise.resolve();
  const prisma = {
    $transaction: (fn: any, options: any) => {
      assert.equal(options.isolationLevel, 'Serializable');
      const result = tail.then(() => fn(tx));
      tail = result.catch(() => {});
      return result;
    }
  };
  return { prisma: prisma as any, row: () => row,
    setLatest: (value: typeof latest) => { latest = value; },
    setMessages: (value: any[]) => { messages = value; } };
}

function failed(overrides: Record<string, unknown> = {}) {
  return {
    id: 'd', gymId: 'g', memberId: 'm', cycleId: 'c2', status: 'FAILED',
    providerStatus: 'retryable_failure', providerMessageId: null,
    attemptCount: 1, maxAttempts: 3, nextAttemptAt: null, updatedAt: input.now, ...overrides
  };
}

test('concurrent reservations produce one winner without sending', async () => {
  const s = store();
  const results = await Promise.all([reserveExpiryIntent(s.prisma, input), reserveExpiryIntent(s.prisma, input)]);
  assert.equal(results.filter(r => r.reserved).length, 1);
  assert.equal(s.row()?.logicalIntentKey, 'EXPIRY_7D:c2');
  assert.equal(s.row()?.attemptCount, 1);
});

test('concurrent retry claims have one winner', async () => {
  const s = store(failed());
  const results = await Promise.all([reserveExpiryIntent(s.prisma, input), reserveExpiryIntent(s.prisma, input)]);
  assert.equal(results.filter(r => r.reserved).length, 1);
  assert.equal(s.row()?.attemptCount, 2);
});

test('unknown outcomes, future retries and exhausted attempts remain blocked', async () => {
  for (const record of [
    failed({ providerStatus: 'unknown_outcome' }),
    failed({ nextAttemptAt: new Date(input.now.getTime() + 1) }),
    failed({ attemptCount: 3 }),
    failed({ providerMessageId: 'mock' }),
    failed({ status: 'SENT' })
  ]) {
    const s = store(record);
    assert.equal((await reserveExpiryIntent(s.prisma, input)).reserved, false);
    assert.equal(s.row()?.attemptCount, record.attemptCount);
  }
});

test('renewal and timezone stage changes invalidate stale reservations', async () => {
  const s = store();
  s.setLatest({ id: 'c3', expiryDate: '2026-02-15' });
  assert.equal((await reserveExpiryIntent(s.prisma, input)).reserved, false);
  assert.equal(s.row(), null);
  const otherZone = store();
  // At this instant New York is still January 7, eight days before expiry.
  assert.equal((await reserveExpiryIntent(otherZone.prisma, { ...input, timeZone: 'America/New_York' })).reserved, false);
  assert.equal(otherZone.row(), null);
});

test('unique and serialization conflicts are reported without a second claim', async () => {
  for (const code of ['P2002', 'P2034']) {
    const prisma = { $transaction: async () => { throw Object.assign(new Error('conflict'), { code }); } };
    const result = await reserveExpiryIntent(prisma as any, input);
    assert.equal(result.reserved, false);
  }
});


test('ambiguous history blocks reservation without assigning it to the current cycle', async () => {
  const s = store();
  s.setMessages([{ status: 'SENT', providerMessageId: 'mock', reminderDispatches: [] }]);
  const result = await reserveExpiryIntent(s.prisma, input);
  assert.equal(result.reserved, false);
  if (!result.reserved) assert.equal(result.reason, 'Historical message cycle requires review');
  assert.equal(s.row(), null);
});

test('linked older-cycle history does not block a new cycle', async () => {
  const s = store();
  s.setMessages([{ status: 'SENT', providerMessageId: 'mock', reminderDispatches: [{
    cycleId: 'c1', memberId: 'm', gymId: 'g', cycle: { memberId: 'm', gymId: 'g' }
  }] }]);
  assert.equal((await reserveExpiryIntent(s.prisma, input)).reserved, true);
});
