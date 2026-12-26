import { PrismaClient } from '@prisma/client';
import { sendWhatsAppTemplate } from './metaWhatsAppProvider';
import { WhatsAppTemplateSendInput, MetaProviderResult } from './types';
import { normalizeIndianMobile } from '../../utils/phone';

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
};

export type SendMemberWhatsAppFailure = {
  ok: false;
  messageId?: string;
  status?: 'FAILED';
  failureReason: string;
};

export type SendMemberWhatsAppResult =
  | SendMemberWhatsAppSuccess
  | SendMemberWhatsAppFailure;

export type WhatsAppProviderFn = (
  input: WhatsAppTemplateSendInput
) => Promise<MetaProviderResult>;

/**
 * Factory creating a testable WhatsApp messaging orchestration service.
 * Supports dependency injection so synthetic tests can pass a mock provider
 * without making external network calls.
 */
export function createMessagingService(
  prisma: PrismaClient,
  whatsappProvider: WhatsAppProviderFn = sendWhatsAppTemplate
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

      // 1. Tenant validation: Look up member by BOTH id and gymId
      const member = await prisma.member.findFirst({
        where: {
          id: memberId,
          gymId,
        },
        select: {
          id: true,
          phone: true,
          gymId: true,
          whatsappConsentStatus: true,
          whatsappConsentPhone: true,
          whatsappConsentWithdrawnAt: true,
        },
      });

      if (!member) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'Member not found in specified gym',
        };
      }

      if (!member.phone || !member.phone.trim()) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'Member has no phone number on record',
        };
      }

      // Enforce explicit WhatsApp consent for the current phone number.
      if (member.whatsappConsentStatus !== 'CONSENTED') {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'WhatsApp consent is not active',
        };
      }
      if (member.whatsappConsentWithdrawnAt) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'WhatsApp consent has been withdrawn',
        };
      }
      const currentPhone = normalizeIndianMobile(member.phone);
      const consentPhone = normalizeIndianMobile(member.whatsappConsentPhone);
      if (!currentPhone || !consentPhone || currentPhone !== consentPhone) {
        return {
          ok: false,
          status: 'FAILED',
          failureReason: 'WhatsApp consent does not match the current phone number',
        };
      }

      // 2. Create QUEUED message row prior to external provider call
      let createdMessage;
      try {
        createdMessage = await prisma.message.create({
          data: {
            gymId,
            memberId: member.id,
            type,
            status: 'QUEUED',
            channel: 'WHATSAPP',
            provider: 'meta',
            providerMessageId: null,
            providerStatus: null,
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
        };
      }

      const messageId = createdMessage.id;

      // 3. Provider invocation (Executed outside of any database transaction)
      let providerResult: MetaProviderResult;
      try {
        providerResult = await whatsappProvider({
          to: member.phone,
          templateName,
          languageCode,
          bodyParameters,
        });
      } catch (provErr: any) {
        providerResult = {
          ok: false,
          provider: 'meta',
          failureReason: 'Unexpected provider execution error',
          retryable: true,
        };
      }

      // 4. Update the SAME Message row based on provider response
      if (providerResult.ok && providerResult.providerMessageId && providerResult.providerMessageId.trim()) {
        try {
          await prisma.message.update({
            where: { id: messageId },
            data: {
              status: 'SENT',
              providerMessageId: providerResult.providerMessageId,
              providerStatus: providerResult.providerStatus || 'accepted',
              failureReason: null,
            },
          });

          return {
            ok: true,
            messageId,
            providerMessageId: providerResult.providerMessageId,
            status: 'SENT',
          };
        } catch (updateErr: any) {
          // If Meta accepted the message but local DB update failed, do NOT re-dispatch WhatsApp.
          return {
            ok: false,
            messageId,
            status: 'FAILED',
            failureReason:
              'Message accepted by provider, but failed to update local status',
          };
        }
      } else {
        // Provider returned failure
        const rawReason =
          'failureReason' in providerResult && providerResult.failureReason
            ? providerResult.failureReason
            : 'WhatsApp delivery failed';
        const safeReason = rawReason
          .replace(/bearer\s+[a-zA-Z0-9._-]+/gi, '[REDACTED]')
          .slice(0, 255);

        try {
          await prisma.message.update({
            where: { id: messageId },
            data: {
              status: 'FAILED',
              providerStatus: 'failed',
              failureReason: safeReason,
            },
          });
        } catch (updateErr: any) {
          // Ignore secondary DB update error
        }

        return {
          ok: false,
          messageId,
          status: 'FAILED',
          failureReason: safeReason,
        };
      }
    },
  };
}

export type MessagingService = ReturnType<typeof createMessagingService>;
