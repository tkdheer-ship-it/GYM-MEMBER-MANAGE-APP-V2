import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMessageDeliveryStats,
  messageMonthKey,
} from '../src/utils/messageDeliveryStats';

test('delivery stats count only webhook-confirmed delivered and failed outcomes', () => {
  const now = new Date('2027-01-15T12:00:00.000Z');
  const messages = [
    {
      sent_at: '2027-01-10T10:00:00.000Z',
      isWebhookVerifiedDelivered: true,
    },
    {
      sent_at: '2027-01-11T10:00:00.000Z',
      isWebhookVerifiedFailed: true,
    },
    {
      sent_at: '2027-01-12T10:00:00.000Z',
      status: 'FAILED',
      providerStatus: 'test_mode',
    },
    {
      sent_at: '2026-12-12T10:00:00.000Z',
      isWebhookVerifiedDelivered: true,
      isWebhookVerifiedFailed: true,
    },
  ];
  assert.deepEqual(calculateMessageDeliveryStats(messages, now), {
    month: '2027-01',
    delivered: 1,
    failed: 1,
  });
});

test('message month falls back from sent_at to createdAt', () => {
  assert.equal(
    messageMonthKey({ sent_at: null, createdAt: '2027-01-03T08:00:00.000Z' }),
    '2027-01',
  );
  assert.equal(messageMonthKey({ sent_at: 'invalid', createdAt: null }), null);
});
