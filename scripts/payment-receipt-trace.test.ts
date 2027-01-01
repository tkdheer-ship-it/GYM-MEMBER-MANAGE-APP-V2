import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ensurePaymentReceiptMessageTrace,
  backfillPendingPaymentReceiptMessageTraces,
} from '../server/services/messaging/paymentReceiptService';

test('completed receipt trace creates the deterministic visible message once', async () => {
  let created: any = null;
  let updateCount = 0;
  const prisma = {
    message: {
      findUnique: async () => null,
      create: async ({ data }: any) => { created = data; return data; },
      updateMany: async () => { updateCount++; return { count: 0 }; },
    },
  } as any;
  const id = await ensurePaymentReceiptMessageTrace(prisma, {
    paymentId: 'pay_123', gymId: 'gym_a', memberId: 'mem_a',
    providerStatus: 'sending_disabled', now: new Date('2027-01-02T10:00:00.000Z'),
  });
  assert.equal(id, 'PAYMENT_RECEIPT_pay_123');
  assert.equal(created.id, id);
  assert.equal(created.gymId, 'gym_a');
  assert.equal(created.memberId, 'mem_a');
  assert.equal(created.type, 'Payment Receipt');
  assert.equal(created.status, 'QUEUED');
  assert.equal(created.providerStatus, 'sending_disabled');
  assert.equal(updateCount, 0);
});

test('receipt trace tenant mismatch is rejected', async () => {
  const prisma = {
    message: {
      findUnique: async () => ({
        id: 'PAYMENT_RECEIPT_pay_123',
        gymId: 'gym_b',
        memberId: 'mem_b',
        status: 'QUEUED',
        providerStatus: 'pending',
      }),
    },
  } as any;
  await assert.rejects(
    () => ensurePaymentReceiptMessageTrace(prisma, {
      paymentId: 'pay_123', gymId: 'gym_a', memberId: 'mem_a', providerStatus: 'pending',
    }),
    /tenant mismatch/,
  );
});

test('pending outbox backfill creates gym-scoped sending-disabled traces only', async () => {
  const created: any[] = [];
  const rows = [
    {
      paymentId: 'pay_a',
      status: 'PENDING',
      payment: {
        id: 'pay_a', gymId: 'gym_a', memberId: 'mem_a', status: 'Completed',
        member: { id: 'mem_a', gymId: 'gym_a', archivedAt: null },
      },
    },
  ];
  const prisma = {
    paymentReceiptOutbox: { findMany: async () => rows },
    message: {
      findUnique: async () => null,
      create: async ({ data }: any) => { created.push(data); return data; },
      updateMany: async () => ({ count: 0 }),
    },
  } as any;
  const count = await backfillPendingPaymentReceiptMessageTraces(prisma, 'gym_a', 50);
  assert.equal(count, 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].id, 'PAYMENT_RECEIPT_pay_a');
  assert.equal(created[0].providerStatus, 'sending_disabled');
  assert.equal(created[0].gymId, 'gym_a');
  assert.equal(created[0].memberId, 'mem_a');
});
