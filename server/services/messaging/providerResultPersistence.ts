import type { Prisma, PrismaClient } from '@prisma/client';

/** Provider data after the network boundary; this module never invokes a provider. */
export type PersistableProviderResult =
  | { ok: true; providerMessageId?: string | null; providerStatus?: string }
  | { ok: false; outcome?: 'rejected' | 'unknown'; retryable?: boolean; failureReason?: string };

function acceptedMessageId(result: PersistableProviderResult): string | null {
  return result.ok ? result.providerMessageId?.trim() || null : null;
}

function explicitRejection(result: PersistableProviderResult | undefined): boolean {
  return !!result && 'outcome' in result && result.outcome === 'rejected';
}

function retryableRejection(result: PersistableProviderResult | undefined): boolean {
  return explicitRejection(result) && !!result && 'retryable' in result && result.retryable === true;
}

function resultFailureReason(result: PersistableProviderResult | undefined, fallback: string): string {
  return result && 'failureReason' in result && result.failureReason ? result.failureReason.slice(0, 255) : fallback;
}

export type PersistedMessageResult =
  | { ok: true; messageId: string; providerMessageId: string; status: 'SENT' }
  | { ok: false; messageId: string; status: 'FAILED'; failureReason: string };

/** Persist the existing Message transition used by createMessagingService. */
export async function persistMessageProviderResult(
  prisma: PrismaClient,
  input: { messageId: string; gymId: string; memberId: string; result: PersistableProviderResult },
): Promise<PersistedMessageResult> {
  const providerMessageId = acceptedMessageId(input.result);
  if (input.result.ok && providerMessageId) {
    try {
      const updated = await prisma.message.updateMany({
        where: { id: input.messageId, gymId: input.gymId, memberId: input.memberId,
          status: 'QUEUED', providerStatus: 'pending' },
        data: { status: 'SENT', providerMessageId, providerStatus: input.result.providerStatus || 'accepted', failureReason: null },
      });
      if (updated.count === 1) return { ok: true, messageId: input.messageId, providerMessageId, status: 'SENT' };
      const existing = await prisma.message.findFirst({
        where: { id: input.messageId, gymId: input.gymId, memberId: input.memberId,
          status: { in: ['SENT', 'DELIVERED'] }, providerMessageId },
        select: { id: true },
      });
      if (existing) return { ok: true, messageId: input.messageId, providerMessageId, status: 'SENT' };
      return { ok: false, messageId: input.messageId, status: 'FAILED',
        failureReason: 'Message state changed before the provider result could be saved; reconciliation is required' };
    } catch {
      return { ok: false, messageId: input.messageId, status: 'FAILED',
        failureReason: 'Message accepted by provider, but failed to update local status' };
    }
  }

  const rawReason = 'failureReason' in input.result
    ? input.result.failureReason || 'WhatsApp delivery failed'
    : 'Provider accepted without a message ID; reconciliation is required';
  const safeReason = rawReason.replace(/bearer\s+[a-zA-Z0-9._-]+/gi, '[REDACTED]').slice(0, 255);
  const unknown = input.result.ok || ('outcome' in input.result && input.result.outcome === 'unknown');
  try {
    const updated = await prisma.message.updateMany({
      where: { id: input.messageId, gymId: input.gymId, memberId: input.memberId,
        status: 'QUEUED', providerStatus: 'pending' },
      data: {
        status: unknown ? 'QUEUED' : 'FAILED',
        providerStatus: unknown ? 'unknown_outcome'
          : retryableRejection(input.result) ? 'retryable_failure' : 'failed',
        failureReason: safeReason,
      },
    });
    if (updated.count !== 1) {
      return { ok: false, messageId: input.messageId, status: 'FAILED',
        failureReason: 'Message state changed before the provider result could be saved; reconciliation is required' };
    }
  } catch {
    // Keep the original service's best-effort message transition behaviour.
  }
  return { ok: false, messageId: input.messageId, status: 'FAILED', failureReason: safeReason };
}

export type PersistedDispatchResult = 'sent' | 'failed' | 'unresolved' | 'skipped';

/** Persist the existing claimed ReminderDispatch transition shared by expiry and dues. */
export async function persistReminderDispatchProviderResult(
  prisma: PrismaClient,
  input: {
    dispatchId: string;
    gymId: string;
    memberId: string;
    attemptCount: number;
    now: Date;
    attempted: boolean;
    messagePersisted?: boolean;
    result?: PersistableProviderResult;
    messageId?: string;
  },
): Promise<PersistedDispatchResult> {
  const providerMessageId = input.result ? acceptedMessageId(input.result) : null;
  if (input.result?.ok && providerMessageId && input.messagePersisted !== false) {
    try {
      const completed = await prisma.reminderDispatch.updateMany({
        where: { id: input.dispatchId, gymId: input.gymId, memberId: input.memberId,
          status: 'QUEUED', providerStatus: 'submitting', reconciliationStatus: 'PENDING',
          attemptCount: input.attemptCount },
        data: { status: 'SENT', providerStatus: input.result.providerStatus || 'accepted',
          providerMessageId, messageId: input.messageId || null, sentAt: input.now, leaseExpiresAt: null },
      });
      return completed.count === 1 ? 'sent' : 'unresolved';
    } catch {
      return 'unresolved';
    }
  }

  const rejected = explicitRejection(input.result);
  const retryable = retryableRejection(input.result);
  const unknown = input.attempted && (!rejected || (input.result?.ok && !providerMessageId));
  try {
    const completed = await prisma.reminderDispatch.updateMany({
      where: { id: input.dispatchId, gymId: input.gymId, memberId: input.memberId,
        status: 'QUEUED', providerStatus: 'submitting', reconciliationStatus: 'PENDING',
        attemptCount: input.attemptCount },
      data: {
        status: rejected || !input.attempted ? 'FAILED' : 'QUEUED',
        providerStatus: rejected ? (retryable ? 'retryable_failure' : 'failed')
          : input.attempted ? 'unknown_outcome' : 'not_sent',
        nextAttemptAt: retryable ? new Date(input.now.getTime() + 60_000) : null,
        failedAt: rejected ? input.now : null,
        providerMessageId,
        messageId: input.messageId || null,
        leaseExpiresAt: null,
        ...(input.result && 'failureReason' in input.result ? { failureReason: resultFailureReason(input.result, 'Provider attempt failed') } : {}),
      },
    });
    if (completed.count !== 1) return 'unresolved';
  } catch {
    return 'unresolved';
  }
  return rejected ? 'failed' : unknown ? 'unresolved' : 'skipped';
}

export interface PersistedReceiptResultInput {
  paymentId: string;
  gymId: string;
  memberId: string;
  messageId: string;
  attemptCount: number;
  maxAttempts: number;
  result: PersistableProviderResult;
  now: Date;
}

export async function claimRetryablePaymentReceiptAttempt(
  prisma: PrismaClient,
  input: { paymentId: string; gymId: string; attemptCount: number; maxAttempts: number; now: Date },
): Promise<{ claimed: true; attemptCount: number } | { claimed: false }> {
  const claim = await prisma.paymentReceiptOutbox.updateMany({
    where: { paymentId: input.paymentId, payment: { is: { gymId: input.gymId } },
      status: 'FAILED', providerStatus: 'retryable_failure', providerMessageId: null,
      attemptCount: { equals: input.attemptCount, lt: input.maxAttempts },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: input.now } }] },
    data: { status: 'PROCESSING', attemptCount: { increment: 1 }, claimedAt: input.now,
      leaseExpiresAt: new Date(input.now.getTime() + 60_000), nextAttemptAt: null },
  });
  return claim.count === 1
    ? { claimed: true, attemptCount: input.attemptCount + 1 }
    : { claimed: false };
}

/**
 * Persist both receipt rows inside the caller's existing Prisma transaction.
 * The caller retains its transaction boundary and error handling.
 */
export async function persistPaymentReceiptProviderResult(
  tx: Prisma.TransactionClient,
  input: PersistedReceiptResultInput,
): Promise<'sent' | 'unknown' | 'retryable_failure' | 'failed'> {
  const providerMessageId = acceptedMessageId(input.result);
  const accepted = input.result.ok && !!providerMessageId;
  const rejected = explicitRejection(input.result);
  const retryable = retryableRejection(input.result) && input.attemptCount < input.maxAttempts;
  const unknown = input.result.ok || ('outcome' in input.result && input.result.outcome === 'unknown');
  const providerStatus = accepted ? ('providerStatus' in input.result ? input.result.providerStatus : undefined) || 'accepted'
    : unknown ? 'unknown_outcome' : retryable ? 'retryable_failure' : 'failed';
  const failureReason = 'failureReason' in input.result
    ? input.result.failureReason || 'Provider rejected the message'
    : 'Provider accepted without a message ID; reconciliation is required';

  const messageUpdate = await tx.message.updateMany({
    where: { id: input.messageId, gymId: input.gymId, memberId: input.memberId, status: 'QUEUED' },
    data: accepted
      ? { status: 'SENT', providerMessageId, providerStatus, failureReason: null }
      : { status: unknown ? 'QUEUED' : 'FAILED', providerMessageId: null, providerStatus,
          failureReason: failureReason.slice(0, 255) },
  });
  const outboxUpdate = await tx.paymentReceiptOutbox.updateMany({
    where: { paymentId: input.paymentId, status: 'PROCESSING', attemptCount: input.attemptCount },
    data: accepted
      ? { status: 'SENT', providerMessageId, providerStatus, failureReason: null, leaseExpiresAt: null }
      : { status: unknown ? 'UNKNOWN' : 'FAILED', providerMessageId: null, providerStatus,
          failureReason: failureReason.slice(0, 255),
          nextAttemptAt: retryable ? new Date(input.now.getTime() + 60_000) : null, leaseExpiresAt: null },
  });
  if (messageUpdate.count !== 1 || outboxUpdate.count !== 1) {
    throw new Error('Receipt result could not be persisted consistently');
  }
  return accepted ? 'sent' : unknown ? 'unknown' : rejected && retryable ? 'retryable_failure' : 'failed';
}

/** Recovery primitive shared by the global scan and fixture-scoped integration tests. */
export async function markExpiredPaymentReceiptAttemptsUnknown(
  prisma: PrismaClient,
  input: { now: Date; paymentId?: string },
): Promise<number> {
  const candidates = await prisma.paymentReceiptOutbox.findMany({
    where: { status: 'PROCESSING', OR: [{ leaseExpiresAt: { lte: input.now } }, { leaseExpiresAt: null }],
      ...(input.paymentId ? { paymentId: input.paymentId } : {}) },
    select: { paymentId: true, attemptCount: true, payment: { select: { gymId: true, memberId: true } } },
  });
  let recovered = 0;
  for (const candidate of candidates) {
    const changed = await prisma.$transaction(async tx => {
      const outboxUpdate = await tx.paymentReceiptOutbox.updateMany({
        where: { paymentId: candidate.paymentId, status: 'PROCESSING', attemptCount: candidate.attemptCount,
          OR: [{ leaseExpiresAt: { lte: input.now } }, { leaseExpiresAt: null }] },
        data: { status: 'UNKNOWN', providerStatus: 'unknown_outcome', leaseExpiresAt: null,
          failureReason: 'Expired processing lease requires reconciliation' },
      });
      if (outboxUpdate.count !== 1) return false;

      const messageId = `PAYMENT_RECEIPT_${candidate.paymentId}`;
      const message = await tx.message.findUnique({ where: { id: messageId } });
      if (!message) return true; // Crash may have happened after outbox claim but before message creation.
      if (message.gymId !== candidate.payment.gymId || message.memberId !== candidate.payment.memberId) {
        throw new Error('Receipt message tenant does not match its payment');
      }

      if (['SENT', 'DELIVERED'].includes(message.status) && message.providerMessageId?.trim()) {
        await tx.paymentReceiptOutbox.updateMany({
          where: { paymentId: candidate.paymentId, status: 'UNKNOWN', providerStatus: 'unknown_outcome' },
          data: { status: message.status === 'DELIVERED' ? 'DELIVERED' : 'SENT',
            providerStatus: message.providerStatus || 'accepted', providerMessageId: message.providerMessageId,
            failureReason: null },
        });
        return true;
      }

      const messageUpdate = await tx.message.updateMany({
        where: { id: messageId, gymId: candidate.payment.gymId, memberId: candidate.payment.memberId,
          status: message.status, providerStatus: message.providerStatus },
        data: { status: 'QUEUED', providerStatus: 'unknown_outcome',
          failureReason: 'Expired receipt attempt requires reconciliation' },
      });
      if (messageUpdate.count !== 1) throw new Error('Receipt message changed during recovery');
      return true;
    });
    if (changed) recovered++;
  }
  return recovered;
}

export interface ReactivationPersistenceInput {
  gymId: string;
  memberId: string;
  dispatchId: string;
  messageId: string;
  result: PersistableProviderResult;
  now: Date;
}

/** Persist both tenant-scoped reactivation result updates in one transaction. */
export async function persistReactivationProviderResult(
  prisma: PrismaClient,
  input: ReactivationPersistenceInput,
): Promise<{ outcome: 'sent' | 'failed' | 'unknown' | 'stale'; providerStatus: string; providerMessageId?: string }> {
  const providerMessageId = acceptedMessageId(input.result);
  const accepted = input.result.ok && !!providerMessageId;
  const rejected = explicitRejection(input.result);
  const retryable = retryableRejection(input.result);
  const providerStatus = accepted ? ('providerStatus' in input.result ? input.result.providerStatus : undefined) || 'accepted'
    : rejected ? (retryable ? 'retryable_failure' : 'failed') : 'unknown_outcome';
  const failureReason = 'failureReason' in input.result
    ? input.result.failureReason || 'Provider outcome is unknown'
    : 'Provider accepted without a message ID; reconciliation is required';

  try {
    return await prisma.$transaction(async tx => {
      const messageUpdate = await tx.message.updateMany({
        where: { id: input.messageId, gymId: input.gymId, memberId: input.memberId,
          status: 'QUEUED', providerStatus: 'submitting' },
        data: accepted
          ? { status: 'SENT', providerMessageId, providerStatus, failureReason: null }
          : { status: rejected ? 'FAILED' : 'QUEUED', providerMessageId: null, providerStatus, failureReason },
      });
      const dispatchUpdate = await tx.reminderDispatch.updateMany({
        where: { id: input.dispatchId, gymId: input.gymId, memberId: input.memberId,
          status: 'QUEUED', providerStatus: 'submitting', reconciliationStatus: 'PENDING' },
        data: accepted
          ? { status: 'SENT', providerMessageId, providerStatus, lastAttemptAt: input.now, leaseExpiresAt: null }
          : { status: rejected ? 'FAILED' : 'QUEUED', providerMessageId: null, providerStatus,
              failureReason, nextAttemptAt: retryable ? new Date(input.now.getTime() + 60_000) : null,
              failedAt: input.now, lastAttemptAt: input.now, leaseExpiresAt: null },
      });
      if (messageUpdate.count !== 1 || dispatchUpdate.count !== 1) {
        throw new Error('Reactivation result lost its conditional claim');
      }
      return accepted
        ? { outcome: 'sent' as const, providerStatus, providerMessageId: providerMessageId! }
        : rejected ? { outcome: 'failed' as const, providerStatus }
          : { outcome: 'unknown' as const, providerStatus };
    });
  } catch {
    return { outcome: 'stale', providerStatus };
  }
}
