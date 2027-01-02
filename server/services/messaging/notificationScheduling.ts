import type { Prisma } from '@prisma/client';
export { calendarDateInZone } from '../../../src/utils/calendarDate';

/** Calendar-based notification scheduling and cooldown policy. */
export type ExpiryStage = '7-day' | '3-day' | 'expired';

const DAY_MS = 86_400_000;
export const OVERDUE_COOLDOWN_MS = DAY_MS;
export const OVERDUE_MAX_FAILURES = 3;

function dayNumber(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
  return ms / DAY_MS;
}

export function expiryStage(expiry: string, today: string): ExpiryStage | null {
  const end = dayNumber(expiry);
  const current = dayNumber(today);
  if (end === null || current === null) return null;
  const remaining = end - current;
  if (remaining >= 4 && remaining <= 7) return '7-day';
  if (remaining >= 1 && remaining <= 3) return '3-day';
  if (remaining >= -3 && remaining <= -1) return 'expired';
  return null;
}

export interface OverdueHistory {
  status: string;
  providerStatus?: string | null;
  providerMessageId?: string | null;
  sent_at?: string | null;
  deliveredAt?: Date | null;
  createdAt: Date;
  retryCount?: number | null;
}

export function overdueDisposition(messages: OverdueHistory[], now: Date) {
  const cutoff = now.getTime() - OVERDUE_COOLDOWN_MS;
  let recentlySent = false;
  let pendingReconciliation = false;
  let recordedNotSent = false;
  let retryableFailure = false;
  let failureNeedsReview = false;
  let retryableAttempts = 0;
  for (const message of messages) {
    const status = message.status.trim().toUpperCase();
    const provider = (message.providerStatus || '').trim().toLowerCase();
    if (provider === 'test_mode') continue;
    const created = new Date(message.createdAt).getTime();
    const recent = (time: number) => Number.isFinite(time) && time > cutoff && time <= now.getTime();
    if (status === 'QUEUED' || ['unknown_outcome', 'unknown', 'pending'].includes(provider)) {
      pendingReconciliation = true;
    } else if (status === 'SENT' || status === 'DELIVERED') {
      if (!message.providerMessageId?.trim() || ['failed', 'rejected'].includes(provider)) {
        pendingReconciliation = true;
        continue;
      }
      const delivered = message.deliveredAt ? new Date(message.deliveredAt).getTime() : NaN;
      const sent = message.sent_at ? Date.parse(message.sent_at) : NaN;
      const timestamp = status === 'DELIVERED' && Number.isFinite(delivered)
        ? delivered : Number.isFinite(sent) ? sent : created;
      if (!Number.isFinite(timestamp) || timestamp > now.getTime()) pendingReconciliation = true;
      else if (recent(timestamp)) recentlySent = true;
    } else if (status === 'RECORDED / NOT SENT' || status === 'RECORDED') {
      if (recent(created)) recordedNotSent = true;
    } else if (status === 'FAILED' && recent(created)) {
      if (provider === 'retryable_failure' && !message.providerMessageId?.trim()) {
        retryableFailure = true;
        retryableAttempts += Math.max(1, (message.retryCount || 0) + 1);
      } else {
        failureNeedsReview = true;
      }
    }
  }
  const retryLimitReached = retryableAttempts >= OVERDUE_MAX_FAILURES;
  const reason = pendingReconciliation ? 'Attempt pending reconciliation'
    : recentlySent ? 'Recently sent'
    : retryLimitReached ? 'Retry limit reached'
    : failureNeedsReview ? 'Failure requires review' : null;
  return {
    canRemind: !reason,
    canRecord: !reason && !recordedNotSent,
    reason,
    recordReason: reason || (recordedNotSent ? 'Already recorded without sending' : null),
    recentlySent, pendingReconciliation, retryableFailure, recordedNotSent,
    retryLimitReached, failureNeedsReview,
    // Compatibility aliases for existing callers.
    deliveredRecently: recentlySent, inFlight: pendingReconciliation, recordedRecently: recordedNotSent
  };
}

// Include unresolved attempts of any age. Other records only matter within
// the rolling cooldown, using either their event time or creation time.
export function overdueHistoryWindow(now: Date) {
  const cutoff = new Date(now.getTime() - OVERDUE_COOLDOWN_MS);
  return { OR: [
    { createdAt: { gte: cutoff } },
    { sent_at: { gte: cutoff.toISOString() } },
    { deliveredAt: { gte: cutoff } },
    { status: 'QUEUED' },
    { status: { in: ['SENT', 'DELIVERED'] }, providerMessageId: null },
    { providerStatus: { in: ['unknown_outcome', 'unknown', 'pending'] } }
  ] };
}

export function expiryIntentKey(stage: ExpiryStage, cycleId: string): string {
  const prefix = { '7-day': 'EXPIRY_7D', '3-day': 'EXPIRY_3D', expired: 'EXPIRY_EXPIRED' }[stage];
  return `${prefix}:${cycleId}`;
}

export function expiryIntentBlocks(intent: {
  status: string; providerStatus?: string | null; providerMessageId?: string | null;
  attemptCount?: number; maxAttempts?: number;
}): boolean {
  const status = intent.status.toUpperCase();
  const provider = (intent.providerStatus || '').toLowerCase();
  if (intent.providerMessageId || ['SENT', 'DELIVERED', 'QUEUED'].includes(status)) return true;
  if (provider === 'unknown_outcome' || provider === 'unknown' || provider === 'pending') return true;
  // Only a confirmed retryable rejection below the attempt limit is eligible.
  return !(status === 'FAILED' && provider === 'retryable_failure' &&
    (intent.attemptCount ?? 0) < (intent.maxAttempts ?? 3));
}

/** A stale cycle must not be selected after a renewal. */
export function resolveCurrentExpiryCycle<T extends { id: string; expiryDate: string; cycleNumber: number }>(
  cycles: T[], memberExpiry: string
): T | null {
  const latest = cycles.reduce<T | null>((best, cycle) =>
    !best || cycle.cycleNumber > best.cycleNumber ? cycle : best, null);
  return latest && latest.expiryDate.slice(0, 10) === memberExpiry.slice(0, 10) ? latest : null;
}

/** Called inside the caller's serializable transaction. Records only, never sends. */
export async function recordOverdueReminder(
  tx: Prisma.TransactionClient, gymId: string, memberId: string, now: Date
): Promise<{ status: 'recorded' } | { status: 'skipped'; reason: string }> {
  const messages = await tx.message.findMany({
    where: { gymId, memberId, type: 'Overdue Reminder', ...overdueHistoryWindow(now) }
  });
  const policy = overdueDisposition(messages, now);
  if (!policy.canRecord) return { status: 'skipped', reason: policy.recordReason! };
  await tx.message.create({
    data: {
      type: 'Overdue Reminder', status: 'Recorded / Not Sent',
      sent_at: now.toISOString(), memberId, gymId
    }
  });
  return { status: 'recorded' };
}

export interface MessageCycleLink {
  cycleId: string;
  memberId: string;
  gymId: string;
  cycle: { memberId: string; gymId: string };
}

/** Unlinked, conflicting or inconsistent history has no reliable cycle identity. */
export function messageCycleIdentity(
  links: MessageCycleLink[], memberId: string, gymId: string
): string | null {
  if (!links.length || links.some(link =>
    link.memberId !== memberId || link.gymId !== gymId ||
    link.cycle.memberId !== memberId || link.cycle.gymId !== gymId
  )) return null;
  const ids = new Set(links.map(link => link.cycleId));
  return ids.size === 1 ? links[0].cycleId : null;
}
