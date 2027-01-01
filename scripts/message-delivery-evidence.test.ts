import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMetaDeliveryEvidence } from '../server/services/messaging/messageDeliveryEvidence';

test('Meta delivered evidence requires provider ID and delivered timestamp', () => {
  assert.deepEqual(classifyMetaDeliveryEvidence({
    provider: 'meta',
    providerMessageId: 'wamid.test',
    status: 'DELIVERED',
    providerStatus: 'delivered',
    deliveredAt: new Date('2027-01-10T10:00:00.000Z'),
  }), { isWebhookVerifiedDelivered: true, isWebhookVerifiedFailed: false });
  assert.equal(classifyMetaDeliveryEvidence({
    provider: 'meta',
    providerMessageId: null,
    status: 'DELIVERED',
    providerStatus: 'delivered',
    deliveredAt: new Date(),
  }).isWebhookVerifiedDelivered, false);
});

test('Meta failed evidence excludes test, retryable, and operator outcomes', () => {
  for (const providerStatus of ['test_mode', 'retryable_failure', 'operator_confirmed_not_sent']) {
    assert.equal(classifyMetaDeliveryEvidence({
      provider: 'meta',
      providerMessageId: 'wamid.test',
      status: 'FAILED',
      providerStatus,
      deliveredAt: null,
    }).isWebhookVerifiedFailed, false);
  }
  assert.equal(classifyMetaDeliveryEvidence({
    provider: 'meta',
    providerMessageId: 'wamid.test',
    status: 'FAILED',
    providerStatus: 'failed',
    deliveredAt: null,
  }).isWebhookVerifiedFailed, true);
});
