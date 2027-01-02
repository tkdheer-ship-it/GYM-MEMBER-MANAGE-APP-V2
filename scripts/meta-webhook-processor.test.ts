import test from 'node:test';
import assert from 'node:assert/strict';
import { processMetaWhatsAppStatusEvents } from '../server/services/messaging/metaWebhookProcessor';
function makeStore(messageStatus = 'QUEUED') {
  const messages: any[] = [{
    id: 'message-1',
    providerMessageId: 'wamid-1',
    status: messageStatus,
    providerStatus: 'accepted',
    gymId: 'gym-a',
    memberId: 'member-a',
  }];
  const dispatches: any[] = [{
    id: 'dispatch-1',
    messageId: 'message-1',
    providerMessageId: 'wamid-1',
    status: messageStatus,
    providerStatus: 'accepted',
    reconciliationStatus: 'PENDING',
    reconciledAt: null,
    reconciliationNotes: null,
  }];
  const tx: any = {
    message: {
      findMany: async ({ where }: any) =>
        messages.filter((m) => m.providerMessageId === where.providerMessageId),
      updateMany: async ({ where, data }: any) => {
        const row = messages.find((m) => m.id === where.id);
        if (!row) return { count: 0 };
        if (where.status?.notIn?.includes(row.status)) return { count: 0 };
        if (where.status === 'DELIVERED' && row.status === 'DELIVERED') return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    reminderDispatch: {
      updateMany: async ({ where, data }: any) => {
        const matching = dispatches.filter((d) => d.messageId === where.messageId);
        let count = 0;
        for (const row of matching) {
          if (where.status?.notIn?.includes(row.status)) continue;
          if (where.status === 'DELIVERED' && row.status === 'DELIVERED') continue;
          Object.assign(row, data);
          count++;
        }
        return { count };
      },
    },
  };
  const prisma = {
    $transaction: async (callback: any) => callback(tx),
  };
  return { prisma: prisma as any, messages, dispatches, tx };
}
const event = (messageStatus: 'SENT' | 'DELIVERED' | 'FAILED' | null, providerStatus: string) => ({
  providerMessageId: 'wamid-1',
  providerStatus,
  messageStatus,
  timestamp: new Date('2026-12-26T05:00:00.000Z'),
  ...(messageStatus === 'FAILED' ? { failureReason: 'Mock delivery failure' } : {}),
});
test('DELIVERED updates the message and linked dispatch together', async () => {
  const store = makeStore();
  await processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].status, 'DELIVERED');
  assert.equal(store.messages[0].deliveredAt.toISOString(), '2026-12-26T05:00:00.000Z');
  assert.equal(store.dispatches[0].deliveredAt.toISOString(), '2026-12-26T05:00:00.000Z');
});
test('payment receipt webhook updates only its tenant-matched outbox row', async () => {
  const store = makeStore();
  const receipt: any = { paymentId: 'p1', providerMessageId: 'wamid-1', providerStatus: 'accepted', status: 'SENT',
    payment: { gymId: 'gym-a', memberId: 'member-a' } };
  store.tx.paymentReceiptOutbox = {
    findUnique: async () => receipt,
    updateMany: async ({ where, data }: any) => {
      if (where.paymentId !== receipt.paymentId || where.providerStatus !== receipt.providerStatus) return { count: 0 };
      Object.assign(receipt, data); return { count: 1 };
    },
  };
  await processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]);
  assert.equal(receipt.status, 'DELIVERED');
  assert.equal(receipt.providerStatus, 'delivered');
});
test('late SENT event cannot downgrade DELIVERED or overwrite its provider status', async () => {
  const store = makeStore('DELIVERED');
  store.messages[0].providerStatus = 'delivered';
  store.dispatches[0].providerStatus = 'delivered';
  await processMetaWhatsAppStatusEvents(store.prisma, [event('SENT', 'sent')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.messages[0].providerStatus, 'delivered');
  assert.equal(store.dispatches[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].providerStatus, 'delivered');
});
test('FAILED event cannot downgrade a delivered message or dispatch', async () => {
  const store = makeStore('DELIVERED');
  store.messages[0].providerStatus = 'delivered';
  store.dispatches[0].providerStatus = 'delivered';
  await processMetaWhatsAppStatusEvents(store.prisma, [event('FAILED', 'failed')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].status, 'DELIVERED');
});
test('DELIVERED can promote a previously FAILED message and dispatch', async () => {
  const store = makeStore('FAILED');
  await processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].status, 'DELIVERED');
});
test('ambiguous provider message IDs are skipped safely', async () => {
  const store = makeStore();
  store.messages.push({ ...store.messages[0], id: 'message-2' });
  await processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]);
  assert.equal(store.messages[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].status, 'QUEUED');
});
test('database errors are propagated so the webhook can return an error', async () => {
  const store = makeStore();
  store.prisma.$transaction = async () => {
    throw new Error('Mock database failure');
  };
  await assert.rejects(
    processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]),
    /Mock database failure/,
  );
});
test('webhook processing does not change manual reconciliation fields', async () => {
  const store = makeStore();
  await processMetaWhatsAppStatusEvents(store.prisma, [event('DELIVERED', 'delivered')]);
  assert.equal(store.dispatches[0].reconciliationStatus, 'PENDING');
  assert.equal(store.dispatches[0].reconciledAt, null);
  assert.equal(store.dispatches[0].reconciliationNotes, null);
});

test('late SENT does not update a dispatch when its message is already DELIVERED', async () => {
  const store = makeStore();
  store.messages[0].status = 'DELIVERED';
  store.messages[0].providerStatus = 'delivered';
  await processMetaWhatsAppStatusEvents(store.prisma, [event('SENT', 'sent')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].providerStatus, 'accepted');
});
test('late SENT does not update a dispatch when its message is already FAILED', async () => {
  const store = makeStore();
  store.messages[0].status = 'FAILED';
  store.messages[0].providerStatus = 'failed';
  await processMetaWhatsAppStatusEvents(store.prisma, [event('SENT', 'sent')]);
  assert.equal(store.messages[0].status, 'FAILED');
  assert.equal(store.dispatches[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].providerStatus, 'accepted');
});
test('late FAILED does not update a dispatch when its message is already DELIVERED', async () => {
  const store = makeStore();
  store.messages[0].status = 'DELIVERED';
  store.messages[0].providerStatus = 'delivered';
  await processMetaWhatsAppStatusEvents(store.prisma, [event('FAILED', 'failed')]);
  assert.equal(store.messages[0].status, 'DELIVERED');
  assert.equal(store.dispatches[0].status, 'QUEUED');
  assert.equal(store.dispatches[0].providerStatus, 'accepted');
});
