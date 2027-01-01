import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchPaymentReceipt, receiptMessageTenantMatchesPayment } from '../server/services/messaging/paymentReceiptService';
import { processReactivationForCycle } from '../server/services/messaging/reactivationService';
import { createCannedMockProvider } from './test-helpers/mockProviderTransport';

const archivedAt = new Date('2026-01-01T00:00:00Z');
const member = { id: 'm1', gymId: 'g1', archivedAt };

test('receipt Message ownership must match the payment gym and member', () => {
  assert.equal(receiptMessageTenantMatchesPayment({ gymId: 'g1', memberId: 'm1' }, 'g1', 'm1'), true);
  assert.equal(receiptMessageTenantMatchesPayment({ gymId: 'g2', memberId: 'm1' }, 'g1', 'm1'), false);
  assert.equal(receiptMessageTenantMatchesPayment({ gymId: 'g1', memberId: 'm2' }, 'g1', 'm1'), false);
  assert.equal(receiptMessageTenantMatchesPayment(null, 'g1', 'm1'), true);
});

test('receipt dispatcher quarantines a cross-gym Message before any provider invocation', async () => {
  const provider = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'mock-only', providerStatus: 'accepted' });
  let quarantine: any;
  const payment = {
    id: 'payment-a', gymId: 'gym-a', memberId: 'member-a', amount: 100, mode: 'cash',
    date: '2026-01-01', status: 'Completed', cycle: null, gym: { name: 'Gym A' },
    member: {
      id: 'member-a', gymId: 'gym-a', name: 'Member A', phone: '9999999999',
      whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919999999999',
      whatsappConsentWithdrawnAt: null, archivedAt: null,
    },
  };
  const outbox = { status: 'PENDING', attemptCount: 0, maxAttempts: 3, nextAttemptAt: null, updatedAt: new Date() };
  const prisma = {
    payment: { findUnique: async () => payment },
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    paymentReceiptOutbox: {
      upsert: async () => outbox,
      findUnique: async () => outbox,
      updateMany: async ({ data }: any) => { quarantine = data; return { count: 1 }; },
    },
    message: { findUnique: async () => ({ id: 'PAYMENT_RECEIPT_payment-a', gymId: 'gym-b', memberId: 'member-b' }) },
  };
  const result = await dispatchPaymentReceipt({
    paymentId: 'payment-a', gymId: 'gym-a', prisma: prisma as any,
    transport: provider,
  });

  assert.equal(result.skipped, true);
  assert.match(result.reason || '', /tenant mismatch requires reconciliation/);
  assert.equal(quarantine.status, 'UNKNOWN');
  assert.equal(quarantine.providerStatus, 'unknown_outcome');
  assert.equal(provider.calls.length, 0);
});

test('archived member payment does not reserve or send a receipt', async () => {
  let reservations = 0;
  const provider = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'mock', providerStatus: 'accepted' });
  const prisma = {
    payment: { findUnique: async () => ({ id: 'p1', gymId: 'g1', memberId: 'm1', status: 'Completed', member }) },
    message: { create: async () => { reservations++; } }
  };
  const result = await dispatchPaymentReceipt({
    paymentId: 'p1', gymId: 'g1', prisma: prisma as any,
    transport: provider
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'Member is archived');
  assert.equal(reservations, 0);
  assert.equal(provider.calls.length, 0);
});

test('archived member cycle does not reserve or send reactivation', async () => {
  let reservations = 0;
  const provider = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'mock', providerStatus: 'accepted' });
  const prisma = {
    reminderConfig: { findUnique: async () => ({ is_active: true }) },
    membershipCycle: { findUnique: async () => ({ id: 'c1', gymId: 'g1', memberId: 'm1', member }) },
    reminderDispatch: { create: async () => { reservations++; } },
    message: { create: async () => { reservations++; } }
  };
  const result = await processReactivationForCycle({
    cycleId: 'c1', gymId: 'g1', asOfDate: '2026-02-01', prisma: prisma as any,
    transport: provider
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'Member is archived');
  assert.equal(reservations, 0);
  assert.equal(provider.calls.length, 0);
});
