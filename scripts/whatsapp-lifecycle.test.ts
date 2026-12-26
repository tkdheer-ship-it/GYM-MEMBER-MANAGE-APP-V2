import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchPaymentReceipt } from '../server/services/messaging/paymentReceiptService';
import { processReactivationForCycle, addCalendarMonthsToDate } from '../server/services/messaging/reactivationService';

function paymentStore(initial?: any) {
  let row = initial;
  const payment = {
    id: 'p1', gymId: 'g1', memberId: 'm1', status: 'Completed', amount: 100,
    member: { name: 'Member', gymId: 'g1', phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null },
    gym: { name: 'Gym' }
  };
  const prisma = {
    payment: { findUnique: async () => payment },
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    message: {
      findUnique: async () => row || null,
      create: async ({ data }: any) => (row = { ...data, updatedAt: new Date() }),
      updateMany: async ({ where, data }: any) => {
        if (!row || row.status !== where.status || row.providerStatus !== where.providerStatus || row.providerMessageId) return { count: 0 };
        row = { ...row, ...data };
        return { count: 1 };
      },
      update: async ({ data }: any) => (row = { ...row, ...data })
    }
  };
  return { prisma: prisma as any, row: () => row };
}

const accepted = async () => ({ ok: true as const, provider: 'meta' as const, providerMessageId: 'mock-id', providerStatus: 'accepted' });

test('disabled receipt sending leaves no record', async () => {
  const store = paymentStore();
  const previous = process.env.ENABLE_WHATSAPP_TEST_SEND;
  process.env.ENABLE_WHATSAPP_TEST_SEND = 'false';
  try {
    const result = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: store.prisma });
    assert.equal(result.skipped, true);
    assert.equal(store.row(), undefined);
  } finally {
    if (previous === undefined) delete process.env.ENABLE_WHATSAPP_TEST_SEND;
    else process.env.ENABLE_WHATSAPP_TEST_SEND = previous;
  }
});

test('accepted receipt is recorded once and duplicates are skipped', async () => {
  const store = paymentStore();
  let calls = 0;
  const args = { paymentId: 'p1', gymId: 'g1', prisma: store.prisma, whatsappProvider: async () => { calls++; return accepted(); } };
  assert.equal((await dispatchPaymentReceipt(args)).ok, true);
  assert.equal(store.row().providerMessageId, 'mock-id');
  assert.equal((await dispatchPaymentReceipt(args)).skipped, true);
  assert.equal(calls, 1);
});

test('explicit retryable failure and historical simulation can be reclaimed', async () => {
  const store = paymentStore();
  const args = { paymentId: 'p1', gymId: 'g1', prisma: store.prisma };
  const failure = async () => ({ ok: false as const, provider: 'meta' as const, failureReason: 'rejected', retryable: true });
  assert.equal((await dispatchPaymentReceipt({ ...args, whatsappProvider: failure })).ok, false);
  assert.equal(store.row().status, 'FAILED');
  assert.equal((await dispatchPaymentReceipt({ ...args, whatsappProvider: accepted })).ok, true);
  const simulated = paymentStore({ status: 'SENT', providerStatus: 'test_mode', providerMessageId: null, updatedAt: new Date() });
  assert.equal((await dispatchPaymentReceipt({ ...args, prisma: simulated.prisma, whatsappProvider: accepted })).ok, true);
});

test('milestones ignore failed and simulated dispatches and clamp calendar months', async () => {
  const prisma = {
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    membershipCycle: {
      findUnique: async () => ({
        id: 'c1', gymId: 'g1', memberId: 'm1', cycleNumber: 1, status: 'EXPIRED', expiryDate: '2025-01-01',
        member: { gymId: 'g1', status: 'Expired', phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null }
      }),
      findMany: async () => []
    },
    reminderDispatch: { findMany: async () => [
      { id: 'a', logicalIntentKey: 'REACTIVATION_36M:c1', status: 'FAILED', providerStatus: 'failed' },
      { id: 'b', logicalIntentKey: 'REACTIVATION_12M:c1', status: 'SENT', providerStatus: 'test_mode' }
    ] }
  };
  const result = await processReactivationForCycle({ cycleId: 'c1', gymId: 'g1', asOfDate: '2025-03-05', dryRun: true, prisma: prisma as any });
  assert.equal(result.stageCode, '60D');
  assert.equal(result.wouldDispatch, true);
  assert.equal(addCalendarMonthsToDate('2025-08-31', 6), '2026-02-28');
});

function reactivationStore(initial: any[] = []) {
  const dispatches = [...initial];
  const messages: any[] = [];
  const prisma = {
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    membershipCycle: {
      findUnique: async () => ({
        id: 'c1', gymId: 'g1', memberId: 'm1', cycleNumber: 1, status: 'EXPIRED', expiryDate: '2025-01-01',
        member: { gymId: 'g1', name: 'Member', status: 'Expired', phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null },
        gym: { name: 'Gym' }
      }),
      findMany: async () => []
    },
    reminderDispatch: {
      findMany: async () => [...dispatches],
      create: async ({ data }: any) => {
        if (dispatches.some(d => d.logicalIntentKey === data.logicalIntentKey)) {
          throw Object.assign(new Error('Unique intent'), { code: 'P2002' });
        }
        const row = { id: 'd' + (dispatches.length + 1), ...data, updatedAt: new Date() };
        dispatches.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const row = dispatches.find(d => d.id === where.id && d.status === where.status && d.providerStatus === where.providerStatus);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      update: async ({ where, data }: any) => Object.assign(dispatches.find(d => d.id === where.id), data)
    },
    message: {
      create: async ({ data }: any) => {
        const row = { id: 'msg' + (messages.length + 1), ...data };
        messages.push(row);
        return row;
      },
      update: async ({ where, data }: any) => Object.assign(messages.find(m => m.id === where.id), data)
    }
  };
  return { prisma: prisma as any, dispatches, messages };
}

test('reactivation skips disabled sends without reserving records', async () => {
  const store = reactivationStore();
  const previous = process.env.ENABLE_WHATSAPP_TEST_SEND;
  process.env.ENABLE_WHATSAPP_TEST_SEND = 'false';
  try {
    const result = await processReactivationForCycle({ cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma });
    assert.equal(result.skipped, true);
    assert.equal(store.dispatches.length, 0);
    assert.equal(store.messages.length, 0);
  } finally {
    if (previous === undefined) delete process.env.ENABLE_WHATSAPP_TEST_SEND;
    else process.env.ENABLE_WHATSAPP_TEST_SEND = previous;
  }
});

test('historical simulated intent is reused for an accepted mock send', async () => {
  const store = reactivationStore([{
    id: 'd0', logicalIntentKey: 'REACTIVATION_7D:c1', status: 'SENT',
    providerStatus: 'test_mode', providerMessageId: null, updatedAt: new Date()
  }]);
  const result = await processReactivationForCycle({
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma, customProvider: accepted
  });
  assert.equal(result.ok, true);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.dispatches[0].providerMessageId, 'mock-id');
  assert.equal(store.messages[0].status, 'SENT');
});

test('concurrent reactivation evaluations share one intent', async () => {
  const store = reactivationStore();
  let calls = 0;
  const args = {
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma,
    customProvider: async () => { calls++; return accepted(); }
  };
  await Promise.all([processReactivationForCycle(args), processReactivationForCycle(args)]);
  assert.equal(calls, 1);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 1);
});

test('unresolved earlier reactivation stage blocks later milestones', async () => {
  const store = reactivationStore([{
    id: 'd1',
    logicalIntentKey: 'REACTIVATION_7D:c1',
    status: 'QUEUED',
    providerStatus: 'unknown_outcome',
    providerMessageId: null,
    updatedAt: new Date()
  }]);
  let calls = 0;
  const result = await processReactivationForCycle({
    cycleId: 'c1',
    gymId: 'g1',
    asOfDate: '2025-03-05',
    prisma: store.prisma,
    customProvider: async () => { calls++; return accepted(); }
  });
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 0);
});test('retryable reactivation failure can reuse the intent', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  const failed = await processReactivationForCycle({
    ...args, customProvider: async () => ({
      ok: false, provider: 'meta', failureReason: 'Mock rejection', retryable: true
    })
  });
  assert.equal(failed.ok, false);
  assert.equal(store.dispatches[0].status, 'FAILED');
  const retried = await processReactivationForCycle({ ...args, customProvider: accepted });
  assert.equal(retried.ok, true);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.dispatches[0].status, 'SENT');
  assert.equal(store.messages.length, 2);
});

test('reactivation provider exception is unknown and is not automatically retried', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  let calls = 0;
  const first = await processReactivationForCycle({
    ...args,
    customProvider: async () => {
      calls++;
      throw new Error('Mock provider timeout');
    }
  });
  assert.equal(first.ok, false);
  assert.equal(first.providerStatus, 'unknown_outcome');
  assert.equal(first.failureReason, 'Mock provider timeout');
  assert.equal(store.dispatches[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].providerStatus, 'unknown_outcome');
  assert.equal(store.messages[0].status, 'QUEUED');
  assert.equal(store.messages[0].providerStatus, 'unknown_outcome');
  const second = await processReactivationForCycle({
    ...args,
    customProvider: async () => { calls++; return accepted(); }
  });
  assert.equal(second.skipped, true);
  assert.equal(calls, 1);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 1);
});test('accepted reactivation is not resent when saving dispatch SENT status fails', async () => {
  const store = reactivationStore();
  const originalUpdate = store.prisma.reminderDispatch.update;
  let calls = 0;
  store.prisma.reminderDispatch.update = async ({ where, data }: any) => {
    if (data.status === 'SENT') {
      throw new Error('Mock database failure saving accepted dispatch');
    }
    return originalUpdate({ where, data });
  };
  const args = {
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma,
    customProvider: async () => { calls++; return accepted(); }
  };
  await assert.rejects(
    processReactivationForCycle(args),
    /Mock database failure saving accepted dispatch/
  );
  assert.equal(calls, 1);
  assert.equal(store.messages[0].status, 'SENT');
  assert.equal(store.messages[0].providerMessageId, 'mock-id');
  assert.equal(store.dispatches[0].status, 'QUEUED');
  store.prisma.reminderDispatch.update = originalUpdate;
  const second = await processReactivationForCycle(args);
  assert.equal(second.skipped, true);
  assert.equal(calls, 1);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 1);
});
test('accepted reactivation is not sent again on a later evaluation', async () => {
  const store = reactivationStore();
  let calls = 0;
  const args = {
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma,
    customProvider: async () => { calls++; return accepted(); }
  };
  assert.equal((await processReactivationForCycle(args)).ok, true);
  const second = await processReactivationForCycle(args);
  assert.equal(second.skipped, true);
  assert.equal(calls, 1);
  assert.equal(store.dispatches.length, 1);
});

test('unresolved receipt attempts are not automatically resent', async () => {
  const store = paymentStore({
    status: 'QUEUED', providerStatus: 'pending', providerMessageId: null, updatedAt: new Date()
  });
  let calls = 0;
  const result = await dispatchPaymentReceipt({
    paymentId: 'p1', gymId: 'g1', prisma: store.prisma,
    whatsappProvider: async () => { calls++; return accepted(); }
  });
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
});

test('non-retryable reactivation failure is not resent', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  await processReactivationForCycle({
    ...args, customProvider: async () => ({
      ok: false, provider: 'meta', failureReason: 'Mock rejection', retryable: false
    })
  });
  let calls = 0;
  const result = await processReactivationForCycle({
    ...args, customProvider: async () => { calls++; return accepted(); }
  });
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
  assert.equal(store.dispatches.length, 1);
});

test('calendar arithmetic handles leap days and rejects invalid dates', async () => {
  const { addCalendarDaysToDate, isCalendarDate } = await import('../server/services/messaging/reactivationService');
  assert.equal(addCalendarDaysToDate('2024-02-28', 1), '2024-02-29');
  assert.equal(addCalendarDaysToDate('2024-12-31', 1), '2025-01-01');
  assert.equal(addCalendarMonthsToDate('2024-02-29', 12), '2025-02-28');
  assert.equal(addCalendarMonthsToDate('2025-01-31', 1), '2025-02-28');
  assert.equal(isCalendarDate('2025-02-29'), false);
  assert.equal(isCalendarDate('2025-13-01'), false);
  assert.throws(() => addCalendarDaysToDate('2025-02-30', 7), RangeError);
});

test('invalid evaluation date is skipped without querying the database', async () => {
  const result = await processReactivationForCycle({
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-02-30', prisma: {} as any
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'Invalid evaluation date');
});

test('gym summary separates failed, skipped and eligible dry-run cycles', async () => {
  const { evaluateReactivationRemindersForGym, evaluateReactivationForAllEnabledGyms } =
    await import('../server/services/messaging/reactivationService');
  const prisma = {
    reminderConfig: {
      findUnique: async () => ({ is_active: true }),
      findMany: async () => [{ gymId: 'g1' }]
    },
    membershipCycle: {
      findMany: async (args: any) => args.where.OR
        ? [{ id: 'eligible' }, { id: 'invalid' }, { id: 'broken' }]
        : [],
      findUnique: async ({ where }: any) => {
        if (where.id === 'broken') throw new Error('Mock database failure');
        return {
          id: where.id, gymId: 'g1', memberId: 'm1', cycleNumber: 1,
          status: 'EXPIRED', expiryDate: where.id === 'invalid' ? '2025-02-30' : '2025-01-01',
          member: { gymId: 'g1', status: 'Expired', phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null }
        };
      }
    },
    reminderDispatch: { findMany: async () => [] }
  };
  const options = { prisma: prisma as any, asOfDate: '2025-01-10', dryRun: true };
  const result = await evaluateReactivationRemindersForGym('g1', options);
  assert.equal(result.evaluatedCycles, 3);
  assert.equal(result.dispatched.length, 1);
  assert.equal(result.dispatched[0].wouldDispatch, true);
  assert.equal(result.failedCycles, 1);
  assert.equal(result.skippedCycles, 1);
  const summary = await evaluateReactivationForAllEnabledGyms(options);
  assert.equal(summary.totalFailedCycles, 1);
  assert.equal(summary.totalDispatched, 0);
  assert.equal(summary.totalWouldDispatch, 1);
  assert.equal(summary.totalSkipped, 1);
  assert.equal(summary.gymsFailed, 1);
});
