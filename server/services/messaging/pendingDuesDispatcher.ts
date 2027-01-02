import type { PrismaClient } from '@prisma/client';
import { normalizeIndianMobile } from '../../utils/phone';
import { messageCycleIdentity, OVERDUE_COOLDOWN_MS } from './notificationScheduling';
import { executeReservedTemplate, type ReservedTemplateResult } from './reservedTemplateExecution';
import type { WhatsAppProviderTransport } from './types';
import { productionProviderTransport } from './providerTransport';
import { isProviderTransportPermitted } from './providerTransport';

export interface PendingDuesInput { gymId: string; memberId: string; now: Date }

type DuesClaim =
  | { reserved: false; reason: string }
  | { reserved: true; dispatchId: string; attemptCount: number; parameters: string[] };

/** Reserve a reconciled dues reminder. No provider calls occur in the transaction. */
export async function reservePendingDues(
  prisma: PrismaClient, input: PendingDuesInput
): Promise<DuesClaim> {
  const skip = (reason: string): DuesClaim => ({ reserved: false, reason });
  try {
    return await prisma.$transaction(async tx => {
      const [member, gym, config] = await Promise.all([
        tx.member.findFirst({ where: { id: input.memberId, gymId: input.gymId },
          select: { name: true, plan: true, phone: true, status: true, archivedAt: true, pending_dues: true,
            whatsappConsentStatus: true, whatsappConsentPhone: true, whatsappConsentWithdrawnAt: true } }),
        tx.gym.findUnique({ where: { id: input.gymId }, select: { name: true, status: true } }),
        tx.reminderConfig.findUnique({ where: { gymId_type: { gymId: input.gymId, type: 'pending-dues' } } })
      ]);
      if (!member || member.archivedAt || ['Suspended', 'Cancelled', 'Inactive'].includes(member.status) ||
          !gym || gym.status !== 'active' || !config?.is_active || member.pending_dues <= 0) {
        return skip('Pending dues reminder is not eligible');
      }
      const currentPhone = normalizeIndianMobile(member.phone);
      const consentPhone = normalizeIndianMobile(member.whatsappConsentPhone);
      if (member.whatsappConsentStatus !== 'CONSENTED' || member.whatsappConsentWithdrawnAt ||
          !currentPhone || !consentPhone || currentPhone !== consentPhone) {
        return skip('Current WhatsApp consent for the member phone is required');
      }
      const cycles = await tx.membershipCycle.findMany({
        where: { gymId: input.gymId, memberId: input.memberId, balanceDue: { gt: 0 } }
      });
      if (cycles.length !== 1) return skip('Outstanding cycle requires review');
      const cycle = cycles[0];
      if (cycle.reconciliationStatus !== 'VERIFIED' || cycle.balanceDue !== member.pending_dues ||
          cycle.planPrice <= 0 || cycle.amountPaid < 0 || cycle.amountPaid + cycle.balanceDue !== cycle.planPrice) {
        return skip('Outstanding balance requires review');
      }
      const history = await tx.message.findMany({
        where: { gymId: input.gymId, memberId: input.memberId,
          OR: [{ templateName: 'gym_pending_dues_reminder' }, { type: 'pending-dues' }] },
        select: { status: true, providerStatus: true, reminderDispatches: { select: {
          cycleId: true, memberId: true, gymId: true, cycle: { select: { memberId: true, gymId: true } }
        } } }
      });
      for (const message of history) {
        const provider = (message.providerStatus || '').toLowerCase();
        if (provider === 'test_mode' || ['RECORDED', 'RECORDED / NOT SENT'].includes(message.status.toUpperCase())) continue;
        const linked = messageCycleIdentity(message.reminderDispatches, input.memberId, input.gymId);
        if (!linked && (['SENT', 'DELIVERED', 'QUEUED'].includes(message.status.toUpperCase()) ||
            ['unknown', 'unknown_outcome', 'pending'].includes(provider))) {
          return skip('Historical message cycle requires review');
        }
      }
      const dispatches = await tx.reminderDispatch.findMany({
        where: { gymId: input.gymId, memberId: input.memberId, reminderType: 'pending-dues' },
        orderBy: { duesSequence: 'desc' }
      });
      if (dispatches.some(d => d.status === 'QUEUED' ||
          ['unknown', 'unknown_outcome', 'pending', 'submitting'].includes(d.providerStatus || ''))) {
        return skip('Earlier attempt requires reconciliation');
      }
      if (dispatches.some(d => ['SENT', 'DELIVERED'].includes(d.status) &&
          (!d.providerMessageId || !d.sentAt || input.now.getTime() - d.sentAt.getTime() < OVERDUE_COOLDOWN_MS))) {
        return skip('Recent or unverified dues delivery requires cooldown or review');
      }
      const latest = dispatches.find(d => d.cycleId === cycle.id);
      const parameters = [member.name, gym.name, cycle.planName || member.plan || 'Standard',
        String(cycle.planPrice), String(cycle.amountPaid), String(cycle.balanceDue)];
      if (latest?.status === 'FAILED') {
        if (latest.providerStatus !== 'retryable_failure' || latest.providerMessageId ||
            latest.attemptCount >= latest.maxAttempts || (latest.nextAttemptAt && latest.nextAttemptAt > input.now)) {
          return skip('Failed attempt requires review or is not yet retryable');
        }
        const claimed = await tx.reminderDispatch.updateMany({
          where: { id: latest.id, status: 'FAILED', providerStatus: 'retryable_failure',
            providerMessageId: null, updatedAt: latest.updatedAt, attemptCount: { lt: latest.maxAttempts },
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: input.now } }] },
          data: { status: 'QUEUED', providerStatus: 'pending', attemptCount: { increment: 1 },
            claimedAt: input.now, lastAttemptAt: input.now, nextAttemptAt: null, messageId: null }
        });
        return claimed.count === 1
          ? { reserved: true, dispatchId: latest.id, attemptCount: latest.attemptCount + 1, parameters }
          : skip('Retry already claimed');
      }
      if (latest) {
        if (!['SENT', 'DELIVERED'].includes(latest.status) || !latest.providerMessageId || !latest.sentAt) {
          return skip('Previous dispatch requires reconciliation');
        }
        if (input.now.getTime() - latest.sentAt.getTime() < OVERDUE_COOLDOWN_MS) return skip('Recently sent');
        if (latest.duesSequence == null) return skip('Previous sequence requires review');
      }
      const sequence = (latest?.duesSequence || 0) + 1;
      const created = await tx.reminderDispatch.create({ data: {
        gymId: input.gymId, memberId: input.memberId, cycleId: cycle.id,
        reminderType: 'pending-dues', templateName: 'gym_pending_dues_reminder', templateLanguage: 'en_IN',
        logicalIntentKey: `PENDING_DUES:${cycle.id}:${sequence}`, duesSequence: sequence,
        status: 'QUEUED', provider: 'meta', providerStatus: 'pending',
        attemptCount: 1, maxAttempts: 3, claimedAt: input.now, lastAttemptAt: input.now
      }, select: { id: true } });
      return { reserved: true, dispatchId: created.id, attemptCount: 1, parameters };
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'P2002' || code === 'P2034') return skip('Concurrent reservation; re-evaluate later');
    throw error;
  }
}

/** No production scheduler invokes this function. The provider must be supplied explicitly. */
export async function executePendingDuesReminder(
  prisma: PrismaClient, input: PendingDuesInput, transport: WhatsAppProviderTransport = productionProviderTransport
): Promise<ReservedTemplateResult> {
  if (!isProviderTransportPermitted(transport)) {
    return { outcome: 'skipped', reason: 'WhatsApp live sending or shared provider is disabled' };
  }
  const claim = await reservePendingDues(prisma, input);
  if ('reason' in claim) return { outcome: 'skipped', reason: claim.reason };
  return executeReservedTemplate(prisma, {
    ...input, dispatchId: claim.dispatchId, attemptCount: claim.attemptCount,
    type: 'pending-dues', templateName: 'gym_pending_dues_reminder', bodyParameters: claim.parameters
  }, transport);
}
