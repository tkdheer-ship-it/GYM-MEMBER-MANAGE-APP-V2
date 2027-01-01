import type { PrismaClient } from '@prisma/client';
import { normalizeIndianMobile } from '../../utils/phone';
import { calendarDateInZone, expiryIntentKey, expiryStage, messageCycleIdentity, type ExpiryStage } from './notificationScheduling';

export interface ExpiryReservationInput {
  gymId: string;
  memberId: string;
  cycleId: string;
  stage: ExpiryStage;
  /** IANA timezone resolved for the gym. */
  timeZone: string;
  now: Date;
}

export type ExpiryReservation =
  | { reserved: true; dispatchId: string; intentKey: string; attemptCount: number }
  | { reserved: false; reason: string; intentKey: string };

const TEMPLATES: Record<ExpiryStage, string> = {
  '7-day': 'gym_expiry_7_day_reminder',
  '3-day': 'gym_expiry_3_day_reminder',
  expired: 'gym_membership_expired_reminder'
};

/**
 * Reserve an intent only. No provider calls are made here. A future dispatcher
 * must recheck eligibility before sending and reconcile uncertain outcomes.
 */
export async function reserveExpiryIntent(
  prisma: PrismaClient, input: ExpiryReservationInput
): Promise<ExpiryReservation> {
  const intentKey = expiryIntentKey(input.stage, input.cycleId);
  const today = calendarDateInZone(input.now, input.timeZone);
  const skip = (reason: string): ExpiryReservation => ({ reserved: false, reason, intentKey });
  try {
    return await prisma.$transaction(async tx => {
      const member = await tx.member.findFirst({
        where: { id: input.memberId, gymId: input.gymId },
        select: { archivedAt: true, status: true, expiry_date: true, phone: true,
          whatsappConsentStatus: true, whatsappConsentPhone: true, whatsappConsentWithdrawnAt: true }
      });
      if (!member || member.archivedAt ||
          ['Suspended', 'Cancelled', 'Inactive'].includes(member.status)) {
        return skip('Member unavailable for reminders');
      }
      const currentPhone = normalizeIndianMobile(member.phone);
      const consentPhone = normalizeIndianMobile(member.whatsappConsentPhone);
      if (member.whatsappConsentStatus !== 'CONSENTED' || member.whatsappConsentWithdrawnAt ||
          !currentPhone || !consentPhone || currentPhone !== consentPhone) {
        return skip('Current WhatsApp consent for the member phone is required');
      }
      const cycle = await tx.membershipCycle.findFirst({
        where: { gymId: input.gymId, memberId: input.memberId },
        orderBy: { cycleNumber: 'desc' },
        select: { id: true, expiryDate: true }
      });
      if (!cycle || cycle.id !== input.cycleId ||
          cycle.expiryDate.slice(0, 10) !== member.expiry_date.slice(0, 10) ||
          expiryStage(member.expiry_date.slice(0, 10), today) !== input.stage ||
          (input.stage !== 'expired' && member.status === 'Expired')) {
        return skip('Cycle or reminder stage is no longer current');
      }
      // Legacy sends without a trustworthy cycle link require reconciliation.
      // Never infer that they belong to this cycle from their timestamps.
      const history = await tx.message.findMany({
        where: { gymId: input.gymId, memberId: input.memberId,
          OR: [{ templateName: TEMPLATES[input.stage] }, { type: input.stage }] },
        select: {
          status: true, providerStatus: true, providerMessageId: true,
          reminderDispatches: { select: {
            cycleId: true, memberId: true, gymId: true,
            cycle: { select: { memberId: true, gymId: true } }
          } }
        }
      });
      for (const message of history) {
        const status = message.status.toUpperCase();
        const provider = (message.providerStatus || '').toLowerCase();
        if (provider === 'test_mode') continue;
        if (!['SENT', 'DELIVERED', 'QUEUED'].includes(status) &&
            !['unknown_outcome', 'unknown', 'pending'].includes(provider)) continue;
        const linkedCycle = messageCycleIdentity(message.reminderDispatches, input.memberId, input.gymId);
        if (!linkedCycle) return skip('Historical message cycle requires review');
        if (linkedCycle === input.cycleId) return skip('Current cycle already sent or unresolved');
      }
      const existing = await tx.reminderDispatch.findUnique({ where: { logicalIntentKey: intentKey } });
      if (!existing) {
        const created = await tx.reminderDispatch.create({
          data: {
            gymId: input.gymId, memberId: input.memberId, cycleId: input.cycleId,
            reminderType: input.stage, logicalIntentKey: intentKey,
            templateName: TEMPLATES[input.stage], templateLanguage: 'en_IN',
            status: 'QUEUED', provider: 'meta', providerStatus: 'pending',
            attemptCount: 1, maxAttempts: 3, claimedAt: input.now, lastAttemptAt: input.now
          },
          select: { id: true }
        });
        return { reserved: true, dispatchId: created.id, intentKey, attemptCount: 1 };
      }
      if (existing.gymId !== input.gymId || existing.memberId !== input.memberId ||
          existing.cycleId !== input.cycleId) return skip('Intent identity mismatch');
      if (existing.status !== 'FAILED' || existing.providerStatus !== 'retryable_failure' ||
          existing.providerMessageId || existing.attemptCount >= existing.maxAttempts ||
          (existing.nextAttemptAt && existing.nextAttemptAt > input.now)) {
        return skip('Intent already reserved, terminal, or awaiting reconciliation or retry');
      }
      const claim = await tx.reminderDispatch.updateMany({
        where: {
          id: existing.id, status: 'FAILED', providerStatus: 'retryable_failure',
          providerMessageId: null, updatedAt: existing.updatedAt,
          attemptCount: { lt: existing.maxAttempts },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: input.now } }]
        },
        data: {
          status: 'QUEUED', providerStatus: 'pending', attemptCount: { increment: 1 },
          claimedAt: input.now, lastAttemptAt: input.now, nextAttemptAt: null
        }
      });
      if (claim.count !== 1) return skip('Intent already claimed');
      return { reserved: true, dispatchId: existing.id, intentKey, attemptCount: existing.attemptCount + 1 };
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'P2002' || code === 'P2034') return skip('Concurrent reservation; re-evaluate later');
    throw error;
  }
}
