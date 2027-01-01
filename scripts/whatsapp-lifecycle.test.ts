import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchPaymentReceipt } from '../server/services/messaging/paymentReceiptService';
import { processReactivationForCycle, addCalendarMonthsToDate, reactivationBusinessDate } from '../server/services/messaging/reactivationService';
import { createCannedMockProvider } from './test-helpers/mockProviderTransport';
import type { MetaProviderResult } from '../server/services/messaging/types';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from '../server/services/messaging/liveSendGate';
import { composeMockMessaging } from './test-helpers/mockComposition';

function paymentStore(initial?: any, backfillPayments: string[] = []) {
  let row = initial;
  let outbox: any = backfillPayments.length ? null : { paymentId: 'p1', status: 'PENDING', attemptCount: 0, maxAttempts: 3, nextAttemptAt: null };
  const cursorValues = new Map<string, string | null>();
  const payment = {
    id: 'p1', gymId: 'g1', memberId: 'm1', status: 'Completed', amount: 100,
    member: { id: 'm1', name: 'Member', gymId: 'g1', phone: '9876543210', whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null },
    gym: { name: 'Gym' }
  };
  const prisma = {
    payment: {
      findUnique: async () => payment,
        findMany: async ({ where, take }: any) => backfillPayments.filter(id => !where.id?.gt || id > where.id.gt).slice(0, take).map(id => ({ id, gymId: 'g1' })),
    },
    member: { findFirst: async () => payment.member },
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    paymentReceiptOutbox: {
      upsert: async ({ create }: any) => outbox || (outbox = { ...create, attemptCount: 0, maxAttempts: 3, nextAttemptAt: null }),
      findUnique: async () => outbox,
      updateMany: async ({ where, data }: any) => {
        if (!outbox || (where.status && (Array.isArray(where.status.in) ? !where.status.in.includes(outbox.status) : outbox.status !== where.status)) ||
            (typeof where.attemptCount === 'number' && outbox.attemptCount !== where.attemptCount) ||
            (where.attemptCount?.equals !== undefined && outbox.attemptCount !== where.attemptCount.equals) ||
            (where.attemptCount?.lt !== undefined && outbox.attemptCount >= where.attemptCount.lt) ||
            (where.OR && !where.OR.some((condition: any) => Object.entries(condition).every(([field, criterion]: [string, any]) =>
              criterion === null ? outbox[field] == null : criterion?.lte ? outbox[field] != null && outbox[field] <= criterion.lte : false)))) return { count: 0 };
        outbox = { ...outbox, ...data, attemptCount: data.attemptCount?.increment ? outbox.attemptCount + data.attemptCount.increment : outbox.attemptCount };
        return { count: 1 };
      },
      findMany: async () => [{ paymentId: 'p1', payment: { gymId: 'g1' } }],
      count: async ({ where }: any) => where.status === outbox?.status ? 1 : 0,
    },
    $transaction: async (callback: any) => callback(prisma),
    auditLog: { create: async () => ({}) },
    message: {
      findUnique: async () => row || null,
      create: async ({ data }: any) => (row = { ...data, updatedAt: new Date() }),
      upsert: async ({ create, update }: any) => {
        if (!row) row = { ...create, updatedAt: new Date() };
        else row = { ...row, ...update, updatedAt: new Date() };
        return { id: row.id };
      },
      updateMany: async ({ where, data }: any) => {
        if (!row || row.status !== where.status || (where.providerStatus !== undefined && row.providerStatus !== where.providerStatus) || row.providerMessageId) return { count: 0 };
        row = { ...row, ...data };
        return { count: 1 };
      },
      update: async ({ data }: any) => (row = { ...row, ...data })
    }
  };
  (prisma as any).automationCursor = {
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
  return { prisma: prisma as any, row: () => row, outbox: () => outbox, cursorValues, payment };
}

const accepted = (): MetaProviderResult => ({ ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
const acceptedTransport = () => createCannedMockProvider(accepted());
const unknownTransport = () => createCannedMockProvider({ ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'Mock timeout' });

test('disabled receipt sending preserves a durable pending outbox intent', async (t) => {
  if (isWhatsAppLiveSendEnabled() && isWhatsAppSharedProviderEnabled()) {
    t.skip('Both live gates are enabled in this process; no production transport call is safe.');
    return;
  }
  const store = paymentStore();
  const result = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: store.prisma });
  assert.equal(result.skipped, true);
  assert.equal(store.row()?.id, 'PAYMENT_RECEIPT_p1');
  assert.equal(store.row()?.status, 'QUEUED');
  assert.equal(store.row()?.providerStatus, 'sending_disabled');
  assert.equal(store.outbox().status, 'PENDING');
});

test('receipt automation blocks withdrawn and mismatched consent before claiming the outbox', async () => {
  for (const change of [
    (member: any) => { member.whatsappConsentStatus = 'OPTED_OUT'; member.whatsappConsentWithdrawnAt = new Date(); },
    (member: any) => { member.whatsappConsentPhone = '+919123456789'; },
  ]) {
    const store = paymentStore(); change(store.payment.member);
    const transport = acceptedTransport();
    const result = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: store.prisma, transport });
    assert.equal(result.skipped, true);
    assert.equal(transport.calls.length, 0);
    assert.equal(store.outbox().status, 'PENDING');
  }
});

test('receipt recovery sends a committed pending intent and an unknown provider timeout is not retried', async () => {
  const { recoverPaymentReceiptOutbox } = await import('../server/services/messaging/paymentReceiptService');
  const store = paymentStore();
  const recoveryTransport = acceptedTransport();
  const recovered = await recoverPaymentReceiptOutbox(store.prisma, { transport: recoveryTransport });
  assert.equal(recovered.sent, 1);
  assert.equal(store.outbox().status, 'SENT');
  assert.equal(recoveryTransport.calls.length, 1);

  const unknown = paymentStore();
  const timedOut = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: unknown.prisma, transport: unknownTransport() });
  assert.equal(timedOut.ok, false);
  assert.equal(unknown.outbox().status, 'UNKNOWN');
  const again = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: unknown.prisma, transport: acceptedTransport() });
  assert.equal(again.skipped, true);
});

test('receipt acceptance without a provider ID is unresolved and recovery never resends it', async () => {
  const store = paymentStore();
  const transport = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: '', providerStatus: 'accepted' });
  const result = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: store.prisma, transport });
  assert.equal(result.ok, false);
  assert.equal(store.outbox().status, 'UNKNOWN');
  assert.equal(store.row().status, 'QUEUED');
  const retry = await dispatchPaymentReceipt({ paymentId: 'p1', gymId: 'g1', prisma: store.prisma, transport: acceptedTransport() });
  assert.equal(retry.skipped, true);
  assert.equal(transport.calls.length, 1);
});

test('expired processing receipt lease becomes unknown instead of being resent', async () => {
  const store = paymentStore();
  store.outbox().status = 'PROCESSING';
  store.outbox().leaseExpiresAt = new Date(0);
  const { recoverPaymentReceiptOutbox } = await import('../server/services/messaging/paymentReceiptService');
  const transport = acceptedTransport();
  const result = await recoverPaymentReceiptOutbox(store.prisma, { transport });
  assert.equal(store.outbox().status, 'UNKNOWN');
  assert.equal(result.unresolved, 1);
  assert.equal(transport.calls.length, 0);
});

test('receipt recovery backfills an older committed payment after restart', async () => {
  const { recoverPaymentReceiptOutbox } = await import('../server/services/messaging/paymentReceiptService');
  const store = paymentStore(undefined, ['p1']);
  const summary = await recoverPaymentReceiptOutbox(store.prisma, { transport: acceptedTransport() });
  assert.equal(summary.backfilled, 1);
  assert.equal(summary.sent, 1);
  assert.equal(store.outbox().status, 'SENT');
  assert.equal(store.cursorValues.get('payment-receipts:backfill'), 'p1');
});

test('duplicate receipt request cannot claim or create a second receipt after first success', async () => {
  const store = paymentStore();
  const transport = acceptedTransport();
  const args = { paymentId: 'p1', gymId: 'g1', prisma: store.prisma, transport };
  await dispatchPaymentReceipt(args);
  const duplicate = await dispatchPaymentReceipt(args);
  assert.equal(duplicate.skipped, true);
  assert.equal(transport.calls.length, 1);
});

test('accepted receipt is recorded once and duplicates are skipped', async () => {
  const store = paymentStore();
  const composition = composeMockMessaging(store.prisma as any, accepted());
  assert.equal((await composition.dispatchPaymentReceipt('p1', 'g1')).ok, true);
  assert.equal(store.row().providerMessageId, 'mock-id');
  assert.equal((await composition.dispatchPaymentReceipt('p1', 'g1')).skipped, true);
  assert.equal(composition.transport.calls.length, 1);
});

test('explicit retryable failure and historical simulation can be reclaimed', async () => {
  const store = paymentStore();
  const args = { paymentId: 'p1', gymId: 'g1', prisma: store.prisma };
  const failure = createCannedMockProvider({ ok: false, provider: 'meta', failureReason: 'rejected', retryable: true, outcome: 'rejected' });
  assert.equal((await dispatchPaymentReceipt({ ...args, transport: failure })).ok, false);
  assert.equal(store.row().status, 'FAILED');
  assert.equal((await dispatchPaymentReceipt({ ...args, transport: acceptedTransport() })).skipped, true);
  store.row().updatedAt = new Date(0); // Advance the mocked retry clock.
  store.outbox().nextAttemptAt = new Date(0);
  const retried = await dispatchPaymentReceipt({ ...args, transport: acceptedTransport() });
  assert.equal(retried.ok, true, JSON.stringify(retried));
  const simulated = paymentStore({ id: 'PAYMENT_RECEIPT_p1', gymId: 'g1', memberId: 'm1', status: 'SENT',
    providerStatus: 'test_mode', providerMessageId: null, updatedAt: new Date() });
  const simulatedResult = await dispatchPaymentReceipt({ ...args, prisma: simulated.prisma, transport: acceptedTransport() });
  assert.equal(simulatedResult.ok, true, JSON.stringify(simulatedResult));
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
  const dispatches = initial.map(row => ({ gymId: 'g1', memberId: 'm1', cycleId: 'c1', attemptCount: 1,
    maxAttempts: 3, nextAttemptAt: null, updatedAt: new Date(), ...row }));
  const messages: any[] = [];
  const member = { id: 'm1', gymId: 'g1', phone: '9876543210', archivedAt: null,
    name: 'Member', status: 'Expired', whatsappConsentStatus: 'CONSENTED',
    whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null };
  const cycle = { id: 'c1', gymId: 'g1', memberId: 'm1', cycleNumber: 1, status: 'EXPIRED', expiryDate: '2025-01-01',
    member, gym: { name: 'Gym' } };
  const prisma = {
    member: { findFirst: async () => member },
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    membershipCycle: {
      findUnique: async () => cycle,
      findMany: async () => []
    },
    reminderDispatch: {
      findMany: async () => [...dispatches],
      findUnique: async ({ where }: any) => dispatches.find(d => d.logicalIntentKey === where.logicalIntentKey) || null,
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
      update: async ({ where, data }: any) => Object.assign(messages.find(m => m.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const row = messages.find(m => m.id === where.id && m.gymId === where.gymId && m.memberId === where.memberId &&
          m.status === where.status && m.providerStatus === where.providerStatus);
        if (!row) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      }
    }
  };
  const cursorValues = new Map<string, string | null>();
  (prisma as any).automationCursor = {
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
  let transactionTail: Promise<unknown> = Promise.resolve();
  (prisma as any).$transaction = (work: (tx: any) => Promise<unknown>) => {
    const result = transactionTail.then(async () => {
      const previousDispatches = dispatches.map(row => ({ ...row }));
      const previousMessages = messages.map(row => ({ ...row }));
      try {
        return await work(prisma);
      } catch (error) {
        dispatches.splice(0, dispatches.length, ...previousDispatches);
        messages.splice(0, messages.length, ...previousMessages);
        throw error;
      }
    });
    transactionTail = result.then(() => undefined, () => undefined);
    return result;
  };
  return { prisma: prisma as any, dispatches, messages, member, cycle };
}

test('reactivation skips disabled sends without reserving records', async (t) => {
  if (isWhatsAppLiveSendEnabled() && isWhatsAppSharedProviderEnabled()) {
    t.skip('Both live gates are enabled in this process; no production transport call is safe.');
    return;
  }
  const store = reactivationStore();
  const result = await processReactivationForCycle({ cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma });
  assert.equal(result.skipped, true);
  assert.equal(store.dispatches.length, 0);
  assert.equal(store.messages.length, 0);
});

test('reactivation blocks withdrawn and phone-mismatched consent before reserving an intent', async () => {
  for (const change of [
    (member: any) => { member.whatsappConsentWithdrawnAt = new Date(); },
    (member: any) => { member.whatsappConsentPhone = '+919123456789'; },
  ]) {
    const store = reactivationStore(); change(store.member);
    const transport = acceptedTransport();
    const result = await processReactivationForCycle({ cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10',
      prisma: store.prisma, transport });
    assert.equal(result.skipped, true);
    assert.equal(store.dispatches.length, 0);
    assert.equal(transport.calls.length, 0);
  }
});

test('historical simulated intent is reused for an accepted mock send', async () => {
  const store = reactivationStore([{
    id: 'd0', logicalIntentKey: 'REACTIVATION_7D:c1', status: 'SENT',
    providerStatus: 'test_mode', providerMessageId: null, updatedAt: new Date()
  }]);
  const result = await processReactivationForCycle({
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma, transport: acceptedTransport()
  });
  assert.equal(result.ok, true);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.dispatches[0].providerMessageId, 'mock-id');
  assert.equal(store.messages[0].status, 'SENT');
});

test('concurrent reactivation evaluations share one intent', async () => {
  const store = reactivationStore();
  const transport = acceptedTransport();
  const args = {
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma,
    transport
  };
  await Promise.all([processReactivationForCycle(args), processReactivationForCycle(args)]);
  assert.equal(transport.calls.length, 1);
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
  const transport = acceptedTransport();
  const result = await processReactivationForCycle({
    cycleId: 'c1',
    gymId: 'g1',
    asOfDate: '2025-03-05',
    prisma: store.prisma,
    transport
  });
  assert.equal(result.skipped, true);
  assert.equal(transport.calls.length, 0);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 0);
});

test('retryable reactivation failure can reuse the intent', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  const failureTransport = createCannedMockProvider({
      ok: false, provider: 'meta', failureReason: 'Mock rejection', retryable: true, outcome: 'rejected'
  });
  const failed = await processReactivationForCycle({ ...args, transport: failureTransport });
  assert.equal(failed.ok, false);
  assert.equal(store.dispatches[0].status, 'FAILED');
  assert.equal((await processReactivationForCycle({ ...args, transport: acceptedTransport() })).skipped, true);
  store.dispatches[0].nextAttemptAt = new Date(0);
  const retried = await processReactivationForCycle({ ...args, transport: acceptedTransport() });
  assert.equal(retried.ok, true);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.dispatches[0].status, 'SENT');
  assert.equal(store.messages.length, 2);
});

test('ambiguous reactivation result is unknown and is not automatically retried', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  const firstTransport = unknownTransport();
  const first = await processReactivationForCycle({ ...args, transport: firstTransport });
  assert.equal(first.ok, false);
  assert.equal(first.providerStatus, 'unknown_outcome');
  assert.match(first.failureReason || '', /Mock timeout/);
  assert.equal(store.dispatches[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].providerStatus, 'unknown_outcome');
  assert.equal(store.messages[0].status, 'QUEUED');
  assert.equal(store.messages[0].providerStatus, 'unknown_outcome');
  const second = await processReactivationForCycle({
    ...args,
    transport: acceptedTransport()
  });
  assert.equal(second.skipped, true);
  assert.equal(firstTransport.calls.length, 1);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 1);
});

test('accepted reactivation is not resent when saving dispatch SENT status fails', async () => {
  const store = reactivationStore();
  const originalUpdateMany = store.prisma.reminderDispatch.updateMany;
  const transport = acceptedTransport();
  store.prisma.reminderDispatch.updateMany = async ({ where, data }: any) => {
    if (data.status === 'SENT') {
      throw new Error('Mock database failure saving accepted dispatch');
    }
    return originalUpdateMany({ where, data });
  };
  const args = {
    cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma, transport
  };
  const first = await processReactivationForCycle(args);
  assert.equal(first.skipped, true);
  assert.equal(transport.calls.length, 1);
  assert.equal(store.messages[0].status, 'QUEUED');
  assert.equal(store.messages[0].providerMessageId, undefined);
  assert.equal(store.dispatches[0].status, 'QUEUED');
  store.prisma.reminderDispatch.updateMany = originalUpdateMany;
  const second = await processReactivationForCycle(args);
  assert.equal(second.skipped, true);
  assert.equal(transport.calls.length, 1);
  assert.equal(store.dispatches.length, 1);
  assert.equal(store.messages.length, 1);
});
test('accepted reactivation is not sent again on a later evaluation', async () => {
  const store = reactivationStore();
  const composition = composeMockMessaging(store.prisma as any, accepted());
  const first = await composition.processReactivation('c1', 'g1', '2025-01-10');
  assert.equal(first.ok, true);
  const second = await composition.processReactivation('c1', 'g1', '2025-01-10');
  assert.equal(second.skipped, true);
  assert.equal(composition.transport.calls.length, 1);
  assert.equal(store.dispatches.length, 1);
});

test('unresolved receipt attempts are not automatically resent', async () => {
  const store = paymentStore({
    status: 'QUEUED', providerStatus: 'pending', providerMessageId: null, updatedAt: new Date()
  });
  const transport = acceptedTransport();
  const result = await dispatchPaymentReceipt({
    paymentId: 'p1', gymId: 'g1', prisma: store.prisma,
    transport
  });
  assert.equal(result.skipped, true);
  assert.equal(transport.calls.length, 0);
});

test('non-retryable reactivation failure is not resent', async () => {
  const store = reactivationStore();
  const args = { cycleId: 'c1', gymId: 'g1', asOfDate: '2025-01-10', prisma: store.prisma };
  await processReactivationForCycle({
    ...args, transport: createCannedMockProvider({
      ok: false, provider: 'meta', failureReason: 'Mock rejection', retryable: false, outcome: 'rejected'
    })
  });
  const transport = acceptedTransport();
  const result = await processReactivationForCycle({
    ...args, transport
  });
  assert.equal(result.skipped, true);
  assert.equal(transport.calls.length, 0);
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

test('reactivation business date uses Asia/Kolkata across UTC date rollover', () => {
  assert.equal(reactivationBusinessDate(new Date('2026-01-01T20:00:00.000Z')), '2026-01-02');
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
    automationCursor: {
      findUnique: async () => null,
      create: async ({ data }: any) => data,
      updateMany: async () => ({ count: 1 }),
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
