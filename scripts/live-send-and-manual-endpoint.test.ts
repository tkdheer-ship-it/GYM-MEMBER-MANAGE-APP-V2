import test from 'node:test';
import assert from 'node:assert/strict';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from '../server/services/messaging/liveSendGate';
import { composeProductionMessaging } from '../server/services/messaging/productionComposition';
import { productionProviderTransport } from '../server/services/messaging/providerTransport';
import { createManualWhatsAppTestHandler, validateManualTemplateRequest, buildManualTemplateParameters } from '../server/services/messaging/manualTestSend';
import { createMessagingService } from '../server/services/messaging/messagingService';
import { createCannedMockProvider } from './test-helpers/mockProviderTransport';

function response() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(value: any) { this.body = value; return this; },
  };
}

function request(user: any, body: any) { return { user, body } as any; }
function manualStore() { return { member: { findFirst: async () => null }, gym: { findUnique: async () => null } } as any; }
const admin = { id: 'admin-user', role: 'admin', gymId: 'gym-a' };
const validBody = { memberId: 'member-a', templateName: 'gym_membership_expiry_reminder' };

test('live-send gates require exact true values and default closed', () => {
  assert.equal(isWhatsAppLiveSendEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(isWhatsAppSharedProviderEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(isWhatsAppLiveSendEnabled({ WHATSAPP_LIVE_SEND_ENABLED: 'false' } as NodeJS.ProcessEnv), false);
  assert.equal(isWhatsAppSharedProviderEnabled({ WHATSAPP_SHARED_PROVIDER_ENABLED: 'TRUE' } as NodeJS.ProcessEnv), false);
  assert.equal(isWhatsAppLiveSendEnabled({ ENABLE_WHATSAPP_TEST_SEND: 'true' } as NodeJS.ProcessEnv), false);
});

test('production composition fixes the transport and accepts no provider override', () => {
  const composition = composeProductionMessaging({} as any);
  assert.equal(productionProviderTransport.kind, 'production-meta');
  assert.equal(typeof composition.sendMemberTemplate, 'function');
  assert.equal(Object.keys(composition).includes('transport'), false);
});

test('canned mock transport is deterministic and records synthetic invocations', async () => {
  const transport = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
  const result = await transport.send({ gymId: 'gym-a', to: '+919876543210', templateName: 'hello', languageCode: 'en', bodyParameters: [] });
  assert.equal(result.ok, true);
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].to, '+919876543210');
  assert.equal(typeof (transport as any).callback, 'undefined');
});

test('mock orchestration uses shared recipient authorization and blocks mismatched or withdrawn recipients', async () => {
  for (const change of [
    (member: any) => { member.whatsappConsentWithdrawnAt = new Date(); },
    (member: any) => { member.whatsappConsentPhone = '+919111111111'; },
  ]) {
    const member: any = { id: 'm', gymId: 'g', phone: '9876543210', archivedAt: null,
      whatsappConsentStatus: 'CONSENTED', whatsappConsentPhone: '+919876543210', whatsappConsentWithdrawnAt: null };
    change(member);
    const transport = createCannedMockProvider({ ok: true, provider: 'meta', providerMessageId: 'mock-id', providerStatus: 'accepted' });
    const service = createMessagingService({ member: { findFirst: async () => member }, message: { create: async () => ({ id: 'msg' }) } } as any, transport);
    const result = await service.sendMemberTemplate({ gymId: 'g', memberId: 'm', type: 'test', templateName: 'hello', languageCode: 'en', bodyParameters: [] });
    assert.equal(result.ok, false);
    assert.equal(transport.calls.length, 0);
  }
});

test('manual template parser rejects caller-controlled fields and derives only approved values', () => {
  assert.deepEqual(validateManualTemplateRequest(validBody), { memberId: 'member-a', templateName: 'gym_membership_expiry_reminder' });
  assert.equal(validateManualTemplateRequest({ ...validBody, languageCode: 'en' }), null);
  assert.equal(validateManualTemplateRequest({ ...validBody, bodyParameters: ['injected'] }), null);
  assert.equal(validateManualTemplateRequest({ memberId: 'm', templateName: 'unapproved' }), null);
  assert.deepEqual(buildManualTemplateParameters('gym_membership_expiry_reminder', { name: 'Ada', expiry_date: '2027-04-05' }, { name: 'Gym' }), ['Ada', 'Gym', '2027-04-05']);
  assert.deepEqual(buildManualTemplateParameters('hello_world', { name: 'Ada', expiry_date: null }, { name: 'Gym' }), []);
  assert.equal(buildManualTemplateParameters('gym_membership_expiry_reminder', { name: 'Ada', expiry_date: null }, { name: 'Gym' }), null);
});

test('manual endpoint rejects unauthenticated and non-privileged requests before send checks', async () => {
  const handler = createManualWhatsAppTestHandler(manualStore());
  const missing = response();
  await handler(request(undefined, validBody), missing as any);
  assert.equal(missing.statusCode, 401);
  const staff = response();
  await handler(request({ id: 'staff', role: 'staff', gymId: 'gym-a' }, validBody), staff as any);
  assert.equal(staff.statusCode, 403);
});

test('manual endpoint remains fail-closed when both actual process gates are disabled', async (t) => {
  if (isWhatsAppLiveSendEnabled() || isWhatsAppSharedProviderEnabled()) {
    t.skip('Current process has a live-send gate enabled; no handler invocation is safe.');
    return;
  }
  const handler = createManualWhatsAppTestHandler(manualStore());
  const result = response();
  await handler(request(admin, validBody), result as any);
  assert.equal(result.statusCode, 503);
});
