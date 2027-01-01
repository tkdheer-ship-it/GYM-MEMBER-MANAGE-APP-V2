import type { PrismaClient } from '@prisma/client';
import { createMessagingService } from './messagingService';
import type { WhatsAppProviderTransport, MetaProviderResult } from './types';
import { persistReminderDispatchProviderResult } from './providerResultPersistence';

export interface ReservedTemplateInput {
  gymId: string;
  memberId: string;
  dispatchId: string;
  attemptCount: number;
  type: string;
  templateName: string;
  bodyParameters: string[];
  now: Date;
}

export interface ReservedTemplateResult {
  outcome: 'sent' | 'skipped' | 'unresolved' | 'failed';
  reason?: string;
  dispatchId?: string;
  messageId?: string;
}

/** Execute an already committed reservation. Never automatically resend an uncertain outcome. */
export async function executeReservedTemplate(
  prisma: PrismaClient, input: ReservedTemplateInput, transport: WhatsAppProviderTransport
): Promise<ReservedTemplateResult> {
  // Consume this claim once. A crash after this point leaves an unresolved
  // attempt, so a second caller cannot submit it again.
  const claim = await prisma.reminderDispatch.updateMany({
    where: { id: input.dispatchId, gymId: input.gymId, memberId: input.memberId,
      status: 'QUEUED', providerStatus: 'pending', attemptCount: input.attemptCount,
      providerMessageId: null },
      data: { providerStatus: 'submitting', lastAttemptAt: input.now,
        leaseExpiresAt: new Date(input.now.getTime() + 60_000) }
  });
  if (claim.count !== 1) return { outcome: 'skipped', reason: 'Dispatch claim already consumed' };

  // Keep the reservation pending across the external call. The existing
  // member-template service creates and updates the associated Message.
  let attempted = false;
  let providerResult: MetaProviderResult | undefined;
  const messaging = createMessagingService(prisma, transport);
  let result: Awaited<ReturnType<typeof messaging.sendMemberTemplate>> | undefined;
  try {
    result = await messaging.sendMemberTemplate({
      gymId: input.gymId, memberId: input.memberId, type: input.type,
      templateName: input.templateName, languageCode: 'en_IN', bodyParameters: input.bodyParameters
    });
  } catch {
    // An exception after invocation has an uncertain external outcome.
  }

  attempted = result?.providerInvoked === true;
  providerResult = result?.providerResult;

  const messageId = result && 'messageId' in result ? result.messageId : undefined;
  const persisted = await persistReminderDispatchProviderResult(prisma, {
    dispatchId: input.dispatchId, gymId: input.gymId, memberId: input.memberId,
    attemptCount: input.attemptCount, now: input.now, attempted, result: providerResult, messageId,
    messagePersisted: !!result?.ok && !!providerResult?.ok && !!providerResult.providerMessageId?.trim(),
  });
  if (persisted === 'sent') return { outcome: 'sent', dispatchId: input.dispatchId, messageId };
  if (persisted === 'unresolved') return { outcome: 'unresolved', dispatchId: input.dispatchId, messageId,
    reason: 'Dispatch outcome requires reconciliation' };
  return {
    outcome: persisted === 'failed' ? 'failed' : 'skipped',
    dispatchId: input.dispatchId, messageId,
    reason: persisted === 'failed' ? 'Provider rejected the message' : 'Message was not submitted'
  };
}
