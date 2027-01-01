import type { MetaWhatsAppStatusEvent } from './metaWebhook';
type WebhookTransaction = {
  message: {
    findMany(args: any): Promise<any[]>;
    updateMany(args: any): Promise<{ count: number }>;
  };
  reminderDispatch: {
    updateMany(args: any): Promise<{ count: number }>;
  };
  paymentReceiptOutbox?: {
    findUnique(args: any): Promise<any | null>;
    updateMany(args: any): Promise<{ count: number }>;
  };
};
type WebhookPrisma = {
  $transaction<T>(callback: (tx: WebhookTransaction) => Promise<T>): Promise<T>;
};
/**
 * Applies Meta delivery events atomically to a Message and its linked
 * ReminderDispatch records. Database errors deliberately propagate so
 * the HTTP handler can return an error and Meta can retry the webhook.
 */
export async function processMetaWhatsAppStatusEvents(
  prisma: WebhookPrisma,
  events: MetaWhatsAppStatusEvent[],
): Promise<void> {
  for (const event of events) {
    if (!event.providerMessageId) continue;
    await prisma.$transaction(async (tx) => {
      const matches = await tx.message.findMany({
        where: { providerMessageId: event.providerMessageId },
        take: 2,
      });
      // Unknown or ambiguous IDs must never update an arbitrary record.
      if (matches.length !== 1) return;
      const message = matches[0];
      const messageWhere = { id: message.id };
      const dispatchWhere = { messageId: message.id };
      const updateReceipt = async (status: 'SENT' | 'DELIVERED' | 'FAILED') => {
        if (!tx.paymentReceiptOutbox) return;
        const receipt = await tx.paymentReceiptOutbox.findUnique({
          where: { providerMessageId: event.providerMessageId },
          select: { paymentId: true, providerStatus: true, payment: { select: { gymId: true, memberId: true } } },
        });
        if (!receipt || receipt.payment.gymId !== message.gymId || receipt.payment.memberId !== message.memberId ||
            (receipt.providerStatus || '').startsWith('operator_confirmed_')) return;
        await tx.paymentReceiptOutbox.updateMany({
          where: { paymentId: receipt.paymentId, providerMessageId: event.providerMessageId,
            providerStatus: receipt.providerStatus },
          data: { status, providerStatus: event.providerStatus,
            ...(status === 'FAILED' ? { failureReason: event.failureReason || 'WhatsApp delivery failed' } : { failureReason: null }) },
        });
      };
      if (event.messageStatus === 'SENT') {
        if (['DELIVERED', 'FAILED'].includes(message.status)) return;
        // SENT is non-terminal. It cannot overwrite DELIVERED or FAILED.
        const where = {
          ...messageWhere,
          status: { notIn: ['DELIVERED', 'FAILED'] },
        };
        const dispatchFilter = {
          ...dispatchWhere,
          status: { notIn: ['DELIVERED', 'FAILED'] },
        };
        await tx.message.updateMany({
          where,
          data: {
            status: 'SENT',
            providerStatus: event.providerStatus,
          },
        });
        await tx.reminderDispatch.updateMany({
          where: dispatchFilter,
          data: {
            status: 'SENT',
            providerMessageId: event.providerMessageId,
            providerStatus: event.providerStatus,
            ...(event.timestamp ? { sentAt: event.timestamp } : {}),
          },
        });
        await updateReceipt('SENT');
        return;
      }
      if (event.messageStatus === 'DELIVERED') {
        // Confirmed delivery is stronger evidence than SENT or FAILED.
        await tx.message.updateMany({
          where: messageWhere,
          data: {
            status: 'DELIVERED',
            providerStatus: event.providerStatus,
            failureReason: null,
            ...(event.timestamp ? { deliveredAt: event.timestamp } : {}),
          },
        });
        await tx.reminderDispatch.updateMany({
          where: dispatchWhere,
          data: {
            status: 'DELIVERED',
            providerMessageId: event.providerMessageId,
            providerStatus: event.providerStatus,
            failureReason: null,
            ...(event.timestamp ? { deliveredAt: event.timestamp } : {}),
          },
        });
        await updateReceipt('DELIVERED');
        return;
      }
      if (event.messageStatus === 'FAILED') {
        if (message.status === 'DELIVERED') return;
        // A failure event cannot reverse an already confirmed delivery.
        await tx.message.updateMany({
          where: {
            ...messageWhere,
            status: { notIn: ['DELIVERED'] },
          },
          data: {
            status: 'FAILED',
            providerStatus: event.providerStatus,
            failureReason: event.failureReason || 'WhatsApp delivery failed',
          },
        });
        await tx.reminderDispatch.updateMany({
          where: {
            ...dispatchWhere,
            status: { notIn: ['DELIVERED'] },
          },
          data: {
            status: 'FAILED',
            providerMessageId: event.providerMessageId,
            providerStatus: event.providerStatus,
            failureReason: event.failureReason || 'WhatsApp delivery failed',
            ...(event.timestamp ? { failedAt: event.timestamp } : {}),
          },
        });
        await updateReceipt('FAILED');
        return;
      }
      // Unknown provider statuses update metadata only on non-terminal records.
      await tx.message.updateMany({
        where: {
          ...messageWhere,
          status: { notIn: ['DELIVERED', 'FAILED'] },
        },
        data: { providerStatus: event.providerStatus },
      });
      await tx.reminderDispatch.updateMany({
        where: {
          ...dispatchWhere,
          status: { notIn: ['DELIVERED', 'FAILED'] },
        },
        data: {
          providerMessageId: event.providerMessageId,
          providerStatus: event.providerStatus,
        },
      });
    });
  }
}

