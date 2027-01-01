import test from 'node:test';
import assert from 'node:assert/strict';
import { createCannedMockProvider } from './test-helpers/mockProviderTransport';
import { composeMockMessaging } from './test-helpers/mockComposition';
import { composeProductionMessaging } from '../server/services/messaging/productionComposition';
import { sendWhatsAppForEligibleMember } from '../server/services/messaging/sendBoundary';
import { productionProviderTransport } from '../server/services/messaging/providerTransport';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from '../server/services/messaging/liveSendGate';

test('canned mock transport returns scripted outcomes without a callback or network surface', async () => {
  const provider = createCannedMockProvider(
    { ok: true, provider: 'meta', providerMessageId: 'synthetic-1', providerStatus: 'accepted' },
    { ok: false, provider: 'meta', retryable: false, outcome: 'unknown', failureReason: 'synthetic timeout' },
  );
  const input = { gymId: 'gym-a', to: '+919999999999', templateName: 'test', languageCode: 'en', bodyParameters: [] };
  assert.equal((await provider.send(input)).ok, true);
  const unknown = await provider.send(input);
  assert.equal('outcome' in unknown && unknown.outcome, 'unknown');
  assert.equal(provider.calls.length, 2);
  assert.equal('fetch' in provider, false);
});

test('production composition fixes the production transport and accepts no provider override', () => {
  const service = composeProductionMessaging({} as any);
  assert.equal(composeProductionMessaging.length, 1);
  assert.ok(service);
});

test('unregistered transports cannot reach the boundary and both production gates stay disabled', async () => {
  const unregistered: any = { kind: 'test-canned', send: async () => {
    throw new Error('unregistered transport must not execute');
  } };
  let lookups = 0;
  const result = await sendWhatsAppForEligibleMember({ member: { findFirst: async () => { lookups++; return null; } } } as any,
    { gymId: 'gym-a', memberId: 'member-a', to: '9999999999', templateName: 'test', languageCode: 'en', bodyParameters: [] },
    unregistered);
  assert.equal(result.providerInvoked, false);
  assert.equal(lookups, 0);
  assert.equal(isWhatsAppLiveSendEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(isWhatsAppSharedProviderEnabled({} as NodeJS.ProcessEnv), false);
});

test('authorized boundary is the only path for registered test composition', async () => {
  const provider = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'synthetic-ok', providerStatus: 'accepted' });
  const prisma = { member: { findFirst: async () => ({ id: 'member-a', gymId: 'gym-a', phone: '9999999999',
    archivedAt: null, whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919999999999', whatsappConsentWithdrawnAt: null }) } };
  const result = await sendWhatsAppForEligibleMember(prisma as any,
    { gymId: 'gym-a', memberId: 'member-a', to: 'wrong-input-is-not-used', templateName: 'test', languageCode: 'en', bodyParameters: [] }, provider);
  assert.equal(result.ok, true);
  assert.equal(provider.calls[0]?.to, '+919999999999');
});

test('wrong-gym recipient is rejected before the canned transport is invoked', async () => {
  let messageCreates = 0;
  const prisma = {
    member: { findFirst: async ({ where }: any) => where.gymId === 'gym-owner'
      ? { id: 'member-a', gymId: 'gym-owner', phone: '9999999999', archivedAt: null,
          whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919999999999', whatsappConsentWithdrawnAt: null }
      : null },
    message: { create: async () => { messageCreates++; return { id: 'message' }; } },
  } as any;
  const composition = composeMockMessaging(prisma,
    { ok: true, provider: 'meta', providerMessageId: 'must-not-send', providerStatus: 'accepted' });
  const result = await composition.messaging.sendMemberTemplate({ gymId: 'gym-attacker', memberId: 'member-a', type: 'test', templateName: 'test', languageCode: 'en', bodyParameters: [] });
  assert.equal(result.ok, false);
  assert.equal(composition.transport.calls.length, 0);
  assert.equal(messageCreates, 0);
});

test('production Meta transport is blocked with live gates disabled', async () => {
  let memberLookups = 0;
  const result = await sendWhatsAppForEligibleMember({ member: { findFirst: async () => { memberLookups++; return null; } } } as any,
    { gymId: 'gym-a', memberId: 'member-a', to: '9999999999', templateName: 'test', languageCode: 'en', bodyParameters: [] },
    productionProviderTransport);
  assert.equal(result.providerInvoked, false);
  assert.equal(memberLookups, 0);
});

test('mock composition exposes shared orchestration without allowing HTTP selection', () => {
  const composition = composeMockMessaging({} as any, { ok: true, provider: 'meta', providerMessageId: 'synthetic', providerStatus: 'accepted' });
  assert.equal(typeof composition.executeExpiryReminder, 'function');
  assert.equal(typeof composition.executePendingDuesReminder, 'function');
  assert.equal(typeof composition.runMemberNotifications, 'function');
  assert.equal(typeof composition.dispatchPaymentReceipt, 'function');
  assert.equal(typeof composition.processReactivation, 'function');
  assert.equal(Object.hasOwn(composition, 'http'), false);
});
