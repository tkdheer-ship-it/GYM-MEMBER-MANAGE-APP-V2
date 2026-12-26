import test from 'node:test';
import assert from 'node:assert/strict';
import { createMessagingService } from '../server/services/messaging/messagingService';
function messagingStore(member: any) {
  const updates: any[] = [];
  let createCalls = 0;
  const prisma = {
    member: {
      findFirst: async () => member,
    },
    message: {
      create: async () => {
        createCalls++;
        return { id: 'mock-message-1' };
      },
      update: async ({ data }: any) => {
        updates.push(data);
        return { id: 'mock-message-1', ...data };
      },
    },
  };
  return {
    prisma: prisma as any,
    updates,
    createCalls: () => createCalls,
  };
}
const validMember = {
  id: 'member-1',
  gymId: 'gym-1',
  phone: '9876543210',
  whatsappConsentStatus: 'CONSENTED',
  whatsappConsentPhone: '+919876543210',
};
const input = {
  gymId: 'gym-1',
  memberId: 'member-1',
  type: 'TEST',
  templateName: 'test_template',
  languageCode: 'en',
  bodyParameters: [],
};
test('does not queue or send when WhatsApp consent is not active', async () => {
  const store = messagingStore({
    ...validMember,
    whatsappConsentStatus: 'UNVERIFIED',
  });
  let providerCalls = 0;
  const service = createMessagingService(
    store.prisma,
    async () => {
      providerCalls++;
      return {
        ok: true,
        provider: 'meta',
        providerMessageId: 'mock-id',
        providerStatus: 'accepted',
      };
    },
  );
  const result = await service.sendMemberTemplate(input);
  assert.equal(result.ok, false);
  assert.equal(providerCalls, 0);
  assert.equal(store.createCalls(), 0);
});
test('does not queue or send when consent belongs to a different phone number', async () => {
  const store = messagingStore({
    ...validMember,
    whatsappConsentPhone: '+919123456789',
  });
  let providerCalls = 0;
  const service = createMessagingService(
    store.prisma,
    async () => {
      providerCalls++;
      return {
        ok: true,
        provider: 'meta',
        providerMessageId: 'mock-id',
        providerStatus: 'accepted',
      };
    },
  );
  const result = await service.sendMemberTemplate(input);
  assert.equal(result.ok, false);
  assert.equal(providerCalls, 0);
  assert.equal(store.createCalls(), 0);
});
test('sends through the injected mock provider when consent matches', async () => {
  const store = messagingStore(validMember);
  let providerCalls = 0;
  const service = createMessagingService(
    store.prisma,
    async (providerInput) => {
      providerCalls++;
      assert.equal(providerInput.to, validMember.phone);
      return {
        ok: true,
        provider: 'meta',
        providerMessageId: 'mock-wamid-1',
        providerStatus: 'accepted',
      };
    },
  );
  const result = await service.sendMemberTemplate(input);
  assert.equal(result.ok, true);
  assert.equal(providerCalls, 1);
  assert.equal(store.createCalls(), 1);
  assert.equal(store.updates.length, 1);
  assert.equal(store.updates[0].status, 'SENT');
  assert.equal(store.updates[0].providerMessageId, 'mock-wamid-1');
});
test('does not mark a message SENT when provider returns an empty message ID', async () => {
  const store = messagingStore(validMember);
  const service = createMessagingService(
    store.prisma,
    async () => ({
      ok: true,
      provider: 'meta',
      providerMessageId: '',
      providerStatus: 'accepted',
    }),
  );
  const result = await service.sendMemberTemplate(input);
  assert.equal(result.ok, false);
  assert.equal(store.createCalls(), 1);
  assert.equal(store.updates.length, 1);
  assert.equal(store.updates[0].status, 'FAILED');
  assert.notEqual(store.updates[0].status, 'SENT');
});