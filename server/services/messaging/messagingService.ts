import type { PrismaClient } from '@prisma/client';
import type { WhatsAppTemplateSendInput, MetaProviderResult, WhatsAppProviderTransport } from './types';
import { sendWhatsAppForEligibleMember } from './sendBoundary';
import { authorizeWhatsAppRecipient } from './recipientAuthorization';
import { productionProviderTransport } from './providerTransport';
import { isProviderTransportPermitted } from './providerTransport';
import { persistMessageProviderResult } from './providerResultPersistence';
export interface SendMemberWhatsAppTemplateInput {
  gymId: string;
  memberId: string;
  type: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
}

export type SendMemberWhatsAppSuccess = {
  ok: true;
  messageId: string;
  providerMessageId: string;
  status: 'SENT';
  providerInvoked?: boolean;
  providerResult?: MetaProviderResult;
};

export type SendMemberWhatsAppFailure = {
  ok: false;
  messageId?: string;
  status?: 'FAILED';
  failureReason: string;
  providerInvoked?: boolean;
  providerResult?: MetaProviderResult;
};

export type SendMemberWhatsAppResult =
  | SendMemberWhatsAppSuccess
  | SendMemberWhatsAppFailure;

/**
 * Factory creating a testable WhatsApp messaging orchestration service.
 * Supports dependency injection so synthetic tests can pass a mock provider
 * without making external network calls.
 */
export function createMessagingService(
  prisma: PrismaClient,
  transport: WhatsAppProviderTransport = productionProviderTransport
) {
  return {
    /**
     * Orchestrates sending a WhatsApp template to a specific gym member.
     *
     * Lifecycle:
     * 1. Validate tenant ownership: Member must belong to gymId.
     * 2. Insert Message record with status "QUEUED" and channel "WHATSAPP".
     * 3. Invoke provider outside any database transaction.
     * 4. Update the SAME Message record to "SENT" (on accepted) or "FAILED".
     *    Never marks status as "DELIVERED" (that occurs exclusively via webhook).
     */
    async sendMemberTemplate(
      input: SendMemberWhatsAppTemplateInput
    ): Promise<SendMemberWhatsAppResult> {
      const {
        gymId,
        memberId,
        type,
        templateName,
        languageCode,
        bodyParameters,
      } = input;

      if (!isProviderTransportPermitted(transport)) {
        return { ok: false, status: 'FAILED', failureReason: 'WhatsApp sending is disabled or provider transport is unavailable.', providerInvoked: false };
      }

      const authorization = await authorizeWhatsAppRecipient(prisma, gymId, memberId);
      if (authorization.authorized === false) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: authorization.reason,
          providerInvoked: false,
        };
      }

      // 2. Create QUEUED message row prior to the guarded provider boundary.
      let createdMessage;
      try {
        createdMessage = await prisma.message.create({
          data: {
            gymId,
            memberId: authorization.memberId,
            type,
            status: 'QUEUED',
            channel: 'WHATSAPP',
            provider: 'meta',
            providerMessageId: null,
            providerStatus: 'pending',
            templateName: templateName.trim(),
            failureReason: null,
            deliveredAt: null,
            retryCount: 0,
            sent_at: new Date().toISOString(),
          },
          select: {
            id: true,
          },
        });
      } catch (dbErr: any) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'Failed to record queued message in database',
          providerInvoked: false,
        };
      }

      const messageId = createdMessage.id;

      // 3. Central gate and recipient authorization are rechecked immediately
      // before the provider call, outside any database transaction.
      const providerResult = await sendWhatsAppForEligibleMember(prisma, {
        gymId, memberId, to: authorization.normalizedPhone, templateName, languageCode, bodyParameters,
      }, transport);

      // 4. Persist the provider result on the same queued Message row.
      const persisted = await persistMessageProviderResult(prisma, {
        messageId, gymId, memberId: authorization.memberId, result: providerResult,
      });
      return { ...persisted, providerInvoked: providerResult.providerInvoked, providerResult };
    },
  };
}

export type MessagingService = ReturnType<typeof createMessagingService>;
