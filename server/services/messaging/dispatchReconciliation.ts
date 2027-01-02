import type { PrismaClient } from '@prisma/client';

const UNKNOWN_PROVIDER_STATES = ['unknown_outcome', 'unknown', 'pending', 'submitting'];
const MAX_EVIDENCE_LENGTH = 500;
export const DISPATCH_RECONCILIATION_STALE_MS = 5 * 60_000;

export interface ReconciliationDecision {
  gymId: string;
  actorUserId: string;
  actorRole: string;
  dispatchId: string;
  decision: 'confirmed_sent' | 'confirmed_not_sent';
  evidence: string;
  providerMessageId?: string;
  now?: Date;
}

export async function listUnresolvedDispatches(
  prisma: PrismaClient,
  gymId: string,
  take = 50,
) {
  const limit = Math.max(1, Math.min(50, Math.floor(take)));
  return prisma.reminderDispatch.findMany({
    where: {
      gymId,
      status: 'QUEUED',
      providerStatus: { in: UNKNOWN_PROVIDER_STATES },
      reconciliationStatus: 'PENDING',
    },
    select: {
      id: true, cycleId: true, reminderType: true, templateName: true,
      status: true, providerStatus: true, providerMessageId: true,
      attemptCount: true, maxAttempts: true, createdAt: true, lastAttemptAt: true, leaseExpiresAt: true,
      messageId: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
}

/** Resolve only after an operator supplies evidence; never retries automatically. */
export async function reconcileUnknownDispatch(
  prisma: PrismaClient,
  input: ReconciliationDecision,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const evidence = input.evidence?.trim();
  if (!evidence || evidence.length < 8 || evidence.length > MAX_EVIDENCE_LENGTH) {
    return { ok: false, reason: 'Evidence must be between 8 and 500 characters' };
  }
  const providerMessageId = input.providerMessageId?.trim();
  if (input.decision === 'confirmed_sent' && !providerMessageId) {
    return { ok: false, reason: 'A provider message ID is required to confirm a send' };
  }
  if (input.decision === 'confirmed_not_sent' && providerMessageId) {
    return { ok: false, reason: 'A provider message ID conflicts with a not-sent decision' };
  }

  const current = await prisma.reminderDispatch.findFirst({
    where: { id: input.dispatchId, gymId: input.gymId },
    select: { id: true, status: true, providerStatus: true, updatedAt: true, messageId: true,
      lastAttemptAt: true, leaseExpiresAt: true },
  });
  const now = input.now || new Date();
  if (!current || current.status !== 'QUEUED' ||
      !UNKNOWN_PROVIDER_STATES.includes((current.providerStatus || '').toLowerCase())) {
    return { ok: false, reason: 'Dispatch is not an unresolved attempt in this gym' };
  }
  if (!current.lastAttemptAt || now.getTime() - current.lastAttemptAt.getTime() < DISPATCH_RECONCILIATION_STALE_MS) {
    return { ok: false, reason: 'Dispatch attempt is too fresh to reconcile safely' };
  }
  if (current.providerStatus?.toLowerCase() === 'submitting' && current.leaseExpiresAt && current.leaseExpiresAt > now) {
    return { ok: false, reason: 'Dispatch submission is still inside its active lease' };
  }

  const sent = input.decision === 'confirmed_sent';
  const providerStatus = sent ? 'operator_confirmed_sent' : 'operator_confirmed_not_sent';
  try {
    const updated = await prisma.$transaction(async tx => {
      if (providerMessageId) {
        const duplicate = await tx.message.findFirst({
          where: { providerMessageId, ...(current.messageId ? { id: { not: current.messageId } } : {}) },
          select: { id: true },
        });
        if (duplicate) return false;
      }
      const claim = await tx.reminderDispatch.updateMany({
        where: {
          id: current.id, gymId: input.gymId, status: current.status,
          providerStatus: current.providerStatus, updatedAt: current.updatedAt,
          reconciliationStatus: 'PENDING',
          ...(current.providerStatus?.toLowerCase() === 'submitting' && current.leaseExpiresAt
            ? { leaseExpiresAt: { lte: now } } : {}),
        },
        data: {
          status: sent ? 'SENT' : 'FAILED',
          providerStatus,
          ...(providerMessageId ? { providerMessageId } : {}),
          reconciliationStatus: sent ? 'OPERATOR_CONFIRMED_SENT' : 'OPERATOR_CONFIRMED_NOT_SENT',
          reconciledAt: now,
          leaseExpiresAt: null,
          reconciliationNotes: evidence,
          ...(sent ? { sentAt: now } : {
            failedAt: now,
            failureCode: 'OPERATOR_CONFIRMED_NOT_SENT',
            failureReason: 'An authorized operator confirmed the provider did not accept this message',
          }),
        },
      });
      if (claim.count !== 1) return false;

      if (current.messageId) {
        const messageUpdate = await tx.message.updateMany({
          where: { id: current.messageId, gymId: input.gymId },
          data: {
            status: sent ? 'SENT' : 'FAILED',
            providerStatus,
            ...(providerMessageId ? { providerMessageId } : {}),
            ...(sent ? {} : { failureReason: 'An authorized operator confirmed the provider did not accept this message' }),
          },
        });
        if (messageUpdate.count !== 1) throw new Error('Linked message missing or outside gym');
      }
      await tx.auditLog.create({
        data: {
          actorUserId: input.actorUserId,
          actorRole: input.actorRole,
          action: sent ? 'WHATSAPP_DISPATCH_CONFIRMED_SENT' : 'WHATSAPP_DISPATCH_CONFIRMED_NOT_SENT',
          targetType: 'ReminderDispatch',
          targetId: current.id,
          gymId: input.gymId,
          metadata: { evidence },
        },
      });
      return true;
    }, { isolationLevel: 'Serializable' });
    return updated ? { ok: true } : { ok: false, reason: 'Dispatch changed during reconciliation' };
  } catch {
    return { ok: false, reason: 'Reconciliation could not be saved safely' };
  }
}
