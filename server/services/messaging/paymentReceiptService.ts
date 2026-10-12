import { PrismaClient } from '@prisma/client';
import { toProviderPhoneDigits } from '../../utils/phone';
import {
  WhatsAppTemplateSendInput,
  MetaProviderResult,
  WhatsAppProviderFn
} from './types';
import { sendWhatsAppTemplate } from './metaWhatsAppProvider';
import { classifyPayment } from '../../../src/utils/paymentClassification';

const defaultPrisma = new PrismaClient();

export interface DispatchPaymentReceiptParams {
  paymentId: string;
  gymId: string;
  prisma?: PrismaClient;
  whatsappProvider?: WhatsAppProviderFn;
}

export interface DispatchPaymentReceiptOptions {
  prisma?: PrismaClient;
  whatsappProvider?: WhatsAppProviderFn;
}

export interface DispatchPaymentReceiptResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string;
  providerMessageId?: string;
}

/**
 * Dispatches a single transactional WhatsApp Payment Receipt for a completed payment.
 *
 * Supported calling conventions:
 * 1. dispatchPaymentReceipt({ paymentId, gymId, prisma?, whatsappProvider? })
 * 2. dispatchPaymentReceipt(paymentId, gymId, { prisma?, whatsappProvider? })
 */
export async function dispatchPaymentReceipt(
  firstArg: string | DispatchPaymentReceiptParams,
  secondArg?: string,
  thirdArg?: DispatchPaymentReceiptOptions
): Promise<DispatchPaymentReceiptResult> {
  let paymentId: string;
  let gymId: string;
  let prismaInstance: PrismaClient;
  let customProvider: WhatsAppProviderFn | undefined;

  if (typeof firstArg === 'string') {
    paymentId = firstArg;
    gymId = secondArg || '';
    prismaInstance = thirdArg?.prisma || defaultPrisma;
    customProvider = thirdArg?.whatsappProvider;
  } else {
    paymentId = firstArg.paymentId;
    gymId = firstArg.gymId;
    prismaInstance = firstArg.prisma || defaultPrisma;
    customProvider = firstArg.whatsappProvider;
  }

  try {
    if (!paymentId || typeof paymentId !== 'string' || !paymentId.trim()) {
      return { ok: false, skipped: true, reason: 'Invalid paymentId provided' };
    }
    if (!gymId || typeof gymId !== 'string' || !gymId.trim()) {
      return { ok: false, skipped: true, reason: 'Invalid gymId provided' };
    }

    const cleanPaymentId = paymentId.trim();
    const cleanGymId = gymId.trim();

    // 1. Reload authoritative database records
    const payment = await prismaInstance.payment.findUnique({
      where: { id: cleanPaymentId },
      include: {
        member: true,
        gym: true,
        cycle: {
          include: {
            payments: {
              orderBy: { createdAt: 'asc' }
            }
          }
        }
      }
    });

    if (!payment) {
      return { ok: false, skipped: true, reason: 'Payment not found' };
    }

    // 2. Status verification: Proceed ONLY when Completed
    if (payment.status !== 'Completed') {
      return {
        ok: false,
        skipped: true,
        reason: `Payment status is ${payment.status}, expected Completed`
      };
    }

    // 3. Strict multi-tenant verification
    if (payment.gymId !== cleanGymId) {
      console.warn(
        `[Payment Receipt] Cross-gym mismatch: payment.gymId (${payment.gymId}) !== requested gymId (${cleanGymId})`
      );
      return {
        ok: false,
        skipped: true,
        reason: 'Cross-gym mismatch: payment does not belong to specified gym'
      };
    }

    if (!payment.member || payment.member.gymId !== cleanGymId) {
      console.warn(
        `[Payment Receipt] Cross-gym mismatch: member.gymId (${payment.member?.gymId}) !== requested gymId (${cleanGymId})`
      );
      return {
        ok: false,
        skipped: true,
        reason: 'Cross-gym mismatch: member does not belong to specified gym'
      };
    }

    // 4. Automation configuration check (Default: OFF / DISABLED)
    const config = await prismaInstance.reminderConfig.findUnique({
      where: {
        gymId_type: {
          gymId: cleanGymId,
          type: 'payment-receipt'
        }
      }
    });

    if (!config || !config.is_active) {
      return {
        ok: false,
        skipped: true,
        reason: 'Payment receipt automation is disabled'
      };
    }

    // 5. Member phone number validation
    const phoneDigits = toProviderPhoneDigits(payment.member.phone);
    if (!phoneDigits) {
      return {
        ok: false,
        skipped: true,
        reason: 'Invalid or missing member phone number'
      };
    }

    // 6. WhatsApp Consent check
    if (payment.member.whatsappConsentStatus !== 'CONSENTED') {
      return {
        ok: false,
        skipped: true,
        reason: `Member WhatsApp consent is ${payment.member.whatsappConsentStatus}, expected CONSENTED`
      };
    }

    // 7. Idempotency Check using deterministic Message.id
    const messageId = `PAYMENT_RECEIPT_${payment.id}`;

    const existingMessage = await prismaInstance.message.findUnique({
      where: { id: messageId }
    });

    if (existingMessage) {
      if (
        existingMessage.status === 'SENT' ||
        existingMessage.status === 'DELIVERED' ||
        existingMessage.status === 'QUEUED'
      ) {
        return {
          ok: true,
          skipped: true,
          reason: 'Receipt already dispatched or in-flight for this payment',
          messageId
        };
      }

      if (existingMessage.status === 'FAILED') {
        return {
          ok: false,
          skipped: true,
          reason: 'Prior dispatch failed; automatic re-dispatch blocked',
          messageId
        };
      }
    }

    // 8. Deterministic Message row reservation (Catches concurrent P2002 duplicate key)
    try {
      await prismaInstance.message.create({
        data: {
          id: messageId,
          gymId: cleanGymId,
          memberId: payment.memberId,
          type: 'Payment Receipt',
          status: 'QUEUED',
          channel: 'WHATSAPP',
          provider: 'meta',
          templateName: 'gym_payment_received_receipt',
          sent_at: new Date().toISOString()
        }
      });
    } catch (createErr: any) {
      if (createErr?.code === 'P2002') {
        return {
          ok: true,
          skipped: true,
          reason: 'Concurrent receipt dispatch prevented by database unique constraint',
          messageId
        };
      }
      throw createErr;
    }

    // 9. Derive cycle-aware payment classification & Meta template parameters
    const classification = classifyPayment(payment);
    const paymentType = classification.paymentFor;
    const memberName = payment.member.name?.trim() || 'Member';
    const amountText = String(payment.amount);
    const paymentMode = payment.mode?.trim() || 'Cash';
    const paymentDate = payment.date?.trim() || new Date().toISOString().split('T')[0];
    const gymName = payment.gym?.name?.trim() || 'Gym Management';

    const templateInput: WhatsAppTemplateSendInput = {
      to: payment.member.phone,
      templateName: 'gym_payment_received_receipt',
      languageCode: 'en_IN',
      bodyParameters: [
        memberName,    // {{1}} Member Name
        amountText,    // {{2}} Payment Amount
        paymentMode,   // {{3}} Payment Mode
        paymentType,   // {{4}} Payment Type (New Membership, Membership Renewal, Due Payment, Membership Payment)
        paymentDate,   // {{5}} Payment Date
        gymName        // {{6}} Gym Name
      ]
    };

    // 10. Provider dispatch with ENABLE_WHATSAPP_TEST_SEND safeguard
    const isTestSendDisabled = process.env.ENABLE_WHATSAPP_TEST_SEND !== 'true';
    let providerResult: MetaProviderResult;

    if (customProvider) {
      providerResult = await customProvider(templateInput);
    } else if (isTestSendDisabled) {
      // Safe development environment: pipeline verified without external network call
      providerResult = {
        ok: true,
        provider: 'meta',
        providerMessageId: '',
        providerStatus: 'test_mode'
      };
    } else {
      providerResult = await sendWhatsAppTemplate(templateInput);
    }

    // 11. Update deterministic Message row
    if (providerResult.ok) {
      const finalProviderMessageId = isTestSendDisabled && !customProvider
        ? null
        : (providerResult.providerMessageId || null);

      const finalProviderStatus = isTestSendDisabled && !customProvider
        ? 'test_mode'
        : (providerResult.providerStatus || 'accepted');

      await prismaInstance.message.update({
        where: { id: messageId },
        data: {
          status: 'SENT',
          providerMessageId: finalProviderMessageId,
          providerStatus: finalProviderStatus,
          failureReason: null
        }
      });

      return {
        ok: true,
        messageId,
        providerMessageId: finalProviderMessageId || undefined
      };
    } else {
      const failureReason =
        'failureReason' in providerResult && providerResult.failureReason
          ? providerResult.failureReason
          : 'Failed to send WhatsApp payment receipt';

      await prismaInstance.message.update({
        where: { id: messageId },
        data: {
          status: 'FAILED',
          providerStatus: 'failed',
          failureReason: failureReason.slice(0, 255)
        }
      });

      return {
        ok: false,
        messageId,
        reason: failureReason
      };
    }
  } catch (error: any) {
    console.error(`[Payment Receipt Dispatch Error for payment ${paymentId}]:`, error);
    // Never rethrow; isolation guarantee prevents affecting caller
    return {
      ok: false,
      reason: error?.message || 'Unexpected payment receipt dispatch error'
    };
  }
}
