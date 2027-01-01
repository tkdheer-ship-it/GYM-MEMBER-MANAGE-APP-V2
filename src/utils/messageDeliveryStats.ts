import { BUSINESS_TIME_ZONE, calendarMonthKeyInZone } from './calendarDate';

export interface MessageDeliveryStatSource {
  sent_at?: string | null;
  createdAt?: string | null;
  status?: string | null;
  provider?: string | null;
  providerMessageId?: string | null;
  providerStatus?: string | null;
  deliveredAt?: string | null;
  isWebhookVerifiedDelivered?: boolean;
  isWebhookVerifiedFailed?: boolean;
}

export function messageMonthKey(message: MessageDeliveryStatSource): string | null {
  const candidates = [message.sent_at, message.createdAt];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const date = new Date(candidate);
    if (Number.isFinite(date.getTime())) {
      return calendarMonthKeyInZone(date, BUSINESS_TIME_ZONE);
    }
  }
  return null;
}

export function calculateMessageDeliveryStats(
  messages: MessageDeliveryStatSource[],
  now: Date = new Date(),
) {
  const month = calendarMonthKeyInZone(now, BUSINESS_TIME_ZONE);
  let delivered = 0;
  let failed = 0;
  for (const message of messages) {
    if (messageMonthKey(message) !== month) continue;
    if (message.isWebhookVerifiedDelivered === true) delivered++;
    if (message.isWebhookVerifiedFailed === true) failed++;
  }
  return { month, delivered, failed };
}
