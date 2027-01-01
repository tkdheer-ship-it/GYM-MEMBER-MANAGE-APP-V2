import type { Prisma, PrismaClient } from '@prisma/client';

export interface ReactivationReservationInput {
  gymId: string;
  memberId: string;
  cycleId: string;
  intentKey: string;
  now: Date;
}

export type ReactivationReservationResult =
  | { reserved: true; dispatchId: string; messageId: string; attemptCount: number }
  | { reserved: false; reason: string };

/** Run only inside the transaction that owns both reservation and Message creation. */
export async function reserveReactivationAttemptInTransaction(
  tx: Prisma.TransactionClient,
  input: ReactivationReservationInput,
): Promise<ReactivationReservationResult> {
  const existing = await tx.reminderDispatch.findUnique({ where: { logicalIntentKey: input.intentKey } });
  let dispatchId: string;
  let attemptCount: number;

  if (existing) {
    if (existing.gymId !== input.gymId || existing.memberId !== input.memberId || existing.cycleId !== input.cycleId) {
      return { reserved: false, reason: 'Intent identity mismatch' };
    }
    const simulatedRetry = existing.providerStatus === 'test_mode' && ['SENT', 'FAILED'].includes(existing.status) &&
      !existing.providerMessageId;
    const explicitRetry = existing.status === 'FAILED' && existing.providerStatus === 'retryable_failure' &&
      !existing.providerMessageId && existing.attemptCount < existing.maxAttempts &&
      (!existing.nextAttemptAt || existing.nextAttemptAt <= input.now);
    if (!simulatedRetry && !explicitRetry) {
      return { reserved: false, reason: 'Intent already claimed or requires reconciliation' };
    }

    const claim = await tx.reminderDispatch.updateMany({
      where: {
        id: existing.id, gymId: input.gymId, memberId: input.memberId, cycleId: input.cycleId,
        logicalIntentKey: input.intentKey, status: existing.status, providerStatus: existing.providerStatus,
        providerMessageId: null, updatedAt: existing.updatedAt,
        ...(explicitRetry ? {
          attemptCount: { lt: existing.maxAttempts },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: input.now } }],
        } : {}),
      },
      data: { status: 'QUEUED', providerStatus: 'submitting', messageId: null,
        attemptCount: { increment: 1 }, claimedAt: input.now, lastAttemptAt: input.now,
        nextAttemptAt: null, leaseExpiresAt: new Date(input.now.getTime() + 60_000) },
    });
    if (claim.count !== 1) return { reserved: false, reason: 'Intent already claimed' };
    dispatchId = existing.id;
    attemptCount = existing.attemptCount + 1;
  } else {
    const created = await tx.reminderDispatch.create({
      data: {
        gymId: input.gymId, memberId: input.memberId, cycleId: input.cycleId,
        reminderType: 'reactivation', templateName: 'gym_member_reactivation', templateLanguage: 'en_IN',
        status: 'QUEUED', logicalIntentKey: input.intentKey, provider: 'meta', providerStatus: 'submitting',
        attemptCount: 1, maxAttempts: 3, claimedAt: input.now, lastAttemptAt: input.now,
        leaseExpiresAt: new Date(input.now.getTime() + 60_000),
      },
      select: { id: true },
    });
    dispatchId = created.id;
    attemptCount = 1;
  }

  const message = await tx.message.create({
    data: {
      type: 'Reactivation', gymId: input.gymId, memberId: input.memberId,
      templateName: 'gym_member_reactivation', status: 'QUEUED', providerStatus: 'submitting',
      channel: 'WHATSAPP', provider: 'meta', sent_at: input.now.toISOString(),
    },
    select: { id: true },
  });
  const linked = await tx.reminderDispatch.updateMany({
    where: { id: dispatchId, gymId: input.gymId, memberId: input.memberId, cycleId: input.cycleId,
      status: 'QUEUED', providerStatus: 'submitting', attemptCount, messageId: null },
    data: { messageId: message.id },
  });
  if (linked.count !== 1) throw new Error('Reactivation Message link lost its claimed dispatch');
  return { reserved: true, dispatchId, messageId: message.id, attemptCount };
}

/** Claim one intent and atomically create/link its Message before provider invocation. */
export async function reserveReactivationAttempt(
  prisma: PrismaClient,
  input: ReactivationReservationInput,
): Promise<ReactivationReservationResult> {
  try {
    return await prisma.$transaction(
      tx => reserveReactivationAttemptInTransaction(tx, input),
      { isolationLevel: 'Serializable' },
    );
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'P2002' || code === 'P2034') return { reserved: false, reason: 'Concurrent intent already claimed' };
    throw error;
  }
}
