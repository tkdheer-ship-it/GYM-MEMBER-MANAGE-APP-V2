import type { Prisma, PrismaClient } from '@prisma/client';
import { classifyPayment } from '../../../src/utils/paymentClassification';
import { normalizeIndianMobile } from '../../utils/phone';
import { advanceKeysetCursor, readKeysetPage } from '../jobs/keysetPagination';
import { sendWhatsAppForEligibleMember } from './sendBoundary';
import type { WhatsAppProviderTransport } from './types';
import { isProviderTransportPermitted, productionProviderTransport } from './providerTransport';
import { BUSINESS_TIME_ZONE, calendarDateInZone } from '../../../src/utils/calendarDate';
import type { WhatsAppTemplateSendInput } from './types';
import {
  claimRetryablePaymentReceiptAttempt,
  markExpiredPaymentReceiptAttemptsUnknown,
  persistPaymentReceiptProviderResult,
} from './providerResultPersistence';

const RECEIPT_TEMPLATE = 'gym_payment_received_receipt';
const LEASE_MS = 60_000;

export interface DispatchPaymentReceiptParams {
  paymentId: string;
  gymId: string;
  prisma?: PrismaClient;
  transport?: WhatsAppProviderTransport;
}
export interface DispatchPaymentReceiptOptions { prisma?: PrismaClient; transport?: WhatsAppProviderTransport }
export interface DispatchPaymentReceiptResult {
  ok: boolean; skipped?: boolean; reason?: string; messageId?: string; providerMessageId?: string;
}

export async function ensurePaymentReceiptMessageTrace(
  prisma: PrismaClient,
  input: { paymentId: string; gymId: string; memberId: string; providerStatus: string; now?: Date },
): Promise<string> {
  const messageId = `PAYMENT_RECEIPT_${input.paymentId}`;
  const now = input.now || new Date();
  const existing = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, gymId: true, memberId: true, status: true, providerStatus: true },
  });
  if (existing && (existing.gymId !== input.gymId || existing.memberId !== input.memberId)) {
    throw new Error('Receipt message tenant mismatch');
  }
  if (!existing) {
    await prisma.message.create({
      data: {
        id: messageId,
        gymId: input.gymId,
        memberId: input.memberId,
        type: 'Payment Receipt',
        status: 'QUEUED',
        channel: 'WHATSAPP',
        provider: 'meta',
        templateName: RECEIPT_TEMPLATE,
        providerStatus: input.providerStatus,
        sent_at: now.toISOString(),
      },
    });
  } else if (existing.status === 'QUEUED') {
    await prisma.message.updateMany({
      where: { id: messageId, gymId: input.gymId, memberId: input.memberId, status: 'QUEUED' },
      data: { providerStatus: input.providerStatus, failureReason: null },
    });
  }
  return messageId;
}

/** Backfill durable Message traces for already-committed eligible receipt outbox rows. */
export async function backfillPendingPaymentReceiptMessageTraces(
  prisma: PrismaClient,
  gymId: string,
  take = 50,
): Promise<number> {
  const limit = Math.max(1, Math.min(50, Math.floor(take)));
  const rows = await prisma.paymentReceiptOutbox.findMany({
    where: {
      status: 'PENDING',
      payment: { is: { gymId, status: 'Completed', member: { is: { gymId, archivedAt: null } } } },
    },
    include: { payment: { select: { id: true, gymId: true, memberId: true, status: true,
      member: { select: { id: true, gymId: true, archivedAt: true } } } } },
    take: limit,
  });
  let backfilled = 0;
  for (const row of rows) {
    const payment = row.payment;
    if (!payment || payment.status !== 'Completed' || payment.gymId !== gymId ||
        payment.member?.gymId !== gymId || payment.member.archivedAt ||
        payment.memberId !== payment.member.id) continue;
    await ensurePaymentReceiptMessageTrace(prisma, {
      paymentId: payment.id,
      gymId,
      memberId: payment.memberId,
      providerStatus: 'sending_disabled',
    });
    backfilled++;
  }
  return backfilled;
}

/** A deterministic receipt Message must remain owned by the payment tenant. */
export function receiptMessageTenantMatchesPayment(
  message: { gymId: string; memberId: string } | null | undefined,
  gymId: string,
  memberId: string,
): boolean {
  return !message || (message.gymId === gymId && message.memberId === memberId);
}

/** Create the receipt intent in the same transaction as its payment. */
export async function enqueuePaymentReceiptOutbox(
  tx: Prisma.TransactionClient,
  paymentId: string,
  _gymId: string,
): Promise<void> {
  await tx.paymentReceiptOutbox.upsert({
    where: { paymentId },
    create: { paymentId, status: 'PENDING', attemptCount: 0, maxAttempts: 3 },
    update: {},
  });
}

export async function dispatchPaymentReceipt(
  firstArg: string | DispatchPaymentReceiptParams,
  secondArg?: string,
  thirdArg?: DispatchPaymentReceiptOptions,
): Promise<DispatchPaymentReceiptResult> {
  const input = typeof firstArg === 'string'
    ? { paymentId: firstArg, gymId: secondArg || '', ...thirdArg }
    : firstArg;
  const prisma = input.prisma;
  if (!prisma || !input.paymentId?.trim() || !input.gymId?.trim()) {
    return { ok: false, skipped: true, reason: 'Payment, gym, and database context are required' };
  }
  const paymentId = input.paymentId.trim();
  const gymId = input.gymId.trim();
  const transport = input.transport || productionProviderTransport;

  try {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: { member: true, gym: true, cycle: { include: { payments: { orderBy: { createdAt: 'asc' } } } } },
    });
    if (!payment || payment.status !== 'Completed' || payment.gymId !== gymId ||
        payment.member?.gymId !== gymId || payment.member.id !== payment.memberId) {
      return { ok: false, skipped: true, reason: 'Completed payment for an active member in this gym is required' };
    }
    if (payment.member.archivedAt) return { ok: false, skipped: true, reason: 'Member is archived' };
    const phone = normalizeIndianMobile(payment.member.phone);
    const consentPhone = normalizeIndianMobile(payment.member.whatsappConsentPhone);
    if (payment.member.whatsappConsentStatus !== 'CONSENTED' || payment.member.whatsappConsentWithdrawnAt ||
        !phone || !consentPhone || phone !== consentPhone) {
      return { ok: false, skipped: true, reason: 'Current WhatsApp consent for the payment recipient is required' };
    }
    const config = await prisma.reminderConfig.findUnique({ where: { gymId_type: { gymId, type: 'payment-receipt' } } });
    if (!config?.is_active) {
      return { ok: false, skipped: true, reason: 'Payment receipt automation is disabled' };
    }
    await prisma.paymentReceiptOutbox.upsert({
      where: { paymentId }, create: { paymentId, status: 'PENDING', attemptCount: 0, maxAttempts: 3 }, update: {},
    });
    const current = await prisma.paymentReceiptOutbox.findUnique({ where: { paymentId } });
    if (!current) return { ok: false, skipped: true, reason: 'Receipt outbox intent is unavailable' };
    const messageId = `PAYMENT_RECEIPT_${paymentId}`;
    const existingMessage = await prisma.message.findUnique({ where: { id: messageId } });
    if (!receiptMessageTenantMatchesPayment(existingMessage, gymId, payment.memberId)) {
      const quarantined = await prisma.paymentReceiptOutbox.updateMany({
        where: { paymentId, status: current.status, attemptCount: current.attemptCount, updatedAt: current.updatedAt },
        data: { status: 'UNKNOWN', providerStatus: 'unknown_outcome', nextAttemptAt: null,
          leaseExpiresAt: null, failureReason: 'Receipt message tenant mismatch requires reconciliation' },
      });
      return { ok: false, skipped: true,
        reason: quarantined.count === 1
          ? 'Receipt message tenant mismatch requires reconciliation'
          : 'Receipt changed during tenant verification',
        messageId };
    }
    if (current.status === 'SENT' || current.status === 'UNKNOWN') {
      return { ok: false, skipped: true, reason: 'Receipt is already sent or requires reconciliation', messageId: `PAYMENT_RECEIPT_${paymentId}` };
    }
    if (current.status === 'FAILED' &&
        (current.providerStatus !== 'retryable_failure' || current.providerMessageId)) {
      return { ok: false, skipped: true, reason: 'Receipt failure is not eligible for automatic retry' };
    }
    if (current.status === 'PROCESSING') {
      if (current.leaseExpiresAt && current.leaseExpiresAt > new Date()) {
        return { ok: false, skipped: true, reason: 'Receipt dispatch is already in progress' };
      }
      await markExpiredPaymentReceiptAttemptsUnknown(prisma, { now: new Date(), paymentId });
      return { ok: false, skipped: true, reason: 'Expired receipt attempt requires reconciliation' };
    }
    if (current.attemptCount >= current.maxAttempts ||
        (current.nextAttemptAt && current.nextAttemptAt > new Date())) {
      return { ok: false, skipped: true, reason: 'Receipt retry is exhausted or not yet due' };
    }

    // Ownership quarantine is a local database safety action, not a send.
    // Keep the live-send gate before any claim or provider invocation.
    if (!isProviderTransportPermitted(transport)) {
      await ensurePaymentReceiptMessageTrace(prisma, {
        paymentId, gymId, memberId: payment.memberId, providerStatus: 'sending_disabled',
      });
      return { ok: false, skipped: true, reason: 'WhatsApp live sending or shared provider is disabled' };
    }
    if (existingMessage?.providerMessageId || (existingMessage && ['SENT', 'DELIVERED'].includes(existingMessage.status) &&
        existingMessage.providerStatus !== 'test_mode')) {
      if (existingMessage.providerMessageId) {
        await prisma.paymentReceiptOutbox.updateMany({
          where: { paymentId, status: current.status, attemptCount: current.attemptCount },
          data: { status: existingMessage.status === 'DELIVERED' ? 'DELIVERED' : 'SENT',
            providerMessageId: existingMessage.providerMessageId, providerStatus: existingMessage.providerStatus || 'accepted' },
        });
      }
      return { ok: false, skipped: true, reason: 'Receipt has already been accepted by the provider', messageId };
    }
    const traceProviderStatus = ['sending_disabled', 'config_disabled', 'consent_required'].includes(
      (existingMessage?.providerStatus || '').toLowerCase(),
    );
    if (existingMessage && ((existingMessage.status === 'QUEUED' && !traceProviderStatus) ||
        ['unknown_outcome', 'unknown', 'submitting'].includes((existingMessage.providerStatus || '').toLowerCase()))) {
      await prisma.paymentReceiptOutbox.updateMany({
        where: { paymentId, status: current.status, attemptCount: current.attemptCount },
        data: { status: 'UNKNOWN', providerStatus: 'unknown_outcome', failureReason: 'Existing receipt message requires reconciliation' },
      });
      return { ok: false, skipped: true, reason: 'Existing receipt attempt requires reconciliation', messageId };
    }
    if (existingMessage && existingMessage.providerStatus !== 'test_mode' &&
        !(existingMessage.status === 'FAILED' && existingMessage.providerStatus === 'retryable_failure' && !existingMessage.providerMessageId)) {
      await prisma.paymentReceiptOutbox.updateMany({
        where: { paymentId, status: current.status, attemptCount: current.attemptCount },
        data: { status: 'UNKNOWN', providerStatus: 'unknown_outcome',
          failureReason: 'Existing receipt failure requires operator reconciliation' },
      });
      return { ok: false, skipped: true, reason: 'Existing receipt failure requires review', messageId };
    }

    const now = new Date();
    let attemptCount: number;
    if (current.status === 'FAILED') {
      const retryClaim = await claimRetryablePaymentReceiptAttempt(prisma, {
        paymentId, gymId, attemptCount: current.attemptCount, maxAttempts: current.maxAttempts, now,
      });
      if (!retryClaim.claimed) return { ok: false, skipped: true, reason: 'Receipt retry was claimed or is not eligible' };
      attemptCount = retryClaim.attemptCount;
    } else {
      const claim = await prisma.paymentReceiptOutbox.updateMany({
        where: { paymentId, status: current.status, attemptCount: current.attemptCount,
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        data: { status: 'PROCESSING', attemptCount: { increment: 1 }, claimedAt: now,
          leaseExpiresAt: new Date(now.getTime() + LEASE_MS), nextAttemptAt: null },
      });
      if (claim.count !== 1) return { ok: false, skipped: true, reason: 'Receipt was claimed by another worker' };
      attemptCount = current.attemptCount + 1;
    }
    const message = await prisma.message.upsert({
      where: { id: messageId },
      create: { id: messageId, gymId, memberId: payment.memberId, type: 'Payment Receipt',
        status: 'QUEUED', channel: 'WHATSAPP', provider: 'meta', templateName: RECEIPT_TEMPLATE,
        providerStatus: 'pending', sent_at: now.toISOString() },
      update: { status: 'QUEUED', providerStatus: 'pending', failureReason: null, retryCount: { increment: 1 } },
      select: { id: true },
    });

    const classification = classifyPayment(payment);
    const templateInput: WhatsAppTemplateSendInput = {
      gymId, to: payment.member.phone, templateName: RECEIPT_TEMPLATE, languageCode: 'en_IN',
      bodyParameters: [payment.member.name?.trim() || 'Member', String(payment.amount),
        payment.mode?.trim() || 'Cash', classification.paymentFor,
        payment.date?.trim() || calendarDateInZone(now, BUSINESS_TIME_ZONE), payment.gym?.name?.trim() || 'Gym Management'],
    };
    const providerResult = await sendWhatsAppForEligibleMember(prisma, {
      ...templateInput, memberId: payment.memberId,
    }, transport);

    const persisted = await prisma.$transaction(tx => persistPaymentReceiptProviderResult(tx, {
      paymentId, gymId, memberId: payment.memberId, messageId: message.id, attemptCount,
      maxAttempts: current.maxAttempts, result: providerResult, now: new Date(),
    }));
    if (persisted === 'sent' && providerResult.ok && providerResult.providerMessageId?.trim()) {
      return { ok: true, messageId: message.id, providerMessageId: providerResult.providerMessageId.trim() };
    }
    const reason = providerResult.ok
      ? 'Provider accepted without a message ID; reconciliation is required'
      : ('failureReason' in providerResult ? providerResult.failureReason : undefined) || 'Provider rejected the message';
    return { ok: false, messageId: message.id, reason };
  } catch {
    // A thrown database error after provider invocation may leave PROCESSING;
    // recovery converts its expired lease to UNKNOWN and never resends it.
    console.error('[Payment Receipt Dispatch Error] Processing failed; receipt state requires normal recovery checks.');
    return { ok: false, reason: 'Payment receipt processing failed; recovery will inspect its durable state' };
  }
}

export interface ReceiptRecoverySummary {
  scanned: number; sent: number; failed: number; unresolved: number; backfilled: number; backfillLimited: boolean;
}
export async function recoverPaymentReceiptOutbox(
  prisma: PrismaClient,
  options: { take?: number; transport?: WhatsAppProviderTransport } = {},
): Promise<ReceiptRecoverySummary> {
  const take = Math.max(1, Math.min(100, Math.floor(options.take || 50)));
  const cursorKey = 'payment-receipts:backfill';
  const page = await readKeysetPage(prisma, cursorKey, take, (after, pageTake) => prisma.payment.findMany({
    where: { status: 'Completed', ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, gymId: true }, orderBy: { id: 'asc' }, take: pageTake,
  }));
  let backfilled = 0;
  for (const payment of page.items) {
    const config = await prisma.reminderConfig.findUnique({ where: { gymId_type: { gymId: payment.gymId, type: 'payment-receipt' } } });
    if (config?.is_active) {
      const prior = await prisma.paymentReceiptOutbox.findUnique({ where: { paymentId: payment.id } });
      if (!prior) {
        await prisma.paymentReceiptOutbox.upsert({
          where: { paymentId: payment.id }, create: { paymentId: payment.id, status: 'PENDING', attemptCount: 0, maxAttempts: 3 }, update: {},
        });
        backfilled++;
      }
    }
    await advanceKeysetCursor(prisma, cursorKey, payment.id);
  }
  await markExpiredPaymentReceiptAttemptsUnknown(prisma, { now: new Date() });
  const outboxCursor = 'payment-receipts:dispatch';
  const outboxPage = await readKeysetPage(prisma, outboxCursor, take, (after, pageTake) => prisma.paymentReceiptOutbox.findMany({
    where: { status: { in: ['PENDING', 'FAILED'] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }],
      ...(after ? { paymentId: { gt: after } } : {}) },
    orderBy: { paymentId: 'asc' }, take: pageTake,
    include: { payment: { select: { gymId: true } } },
  }));
  const summary: ReceiptRecoverySummary = { scanned: outboxPage.items.length, sent: 0, failed: 0, unresolved: 0, backfilled, backfillLimited: page.hasMore || outboxPage.hasMore };
  for (const row of outboxPage.items) {
    const result = await dispatchPaymentReceipt({ paymentId: row.paymentId, gymId: row.payment.gymId, prisma, transport: options.transport });
    if (result.ok) summary.sent++;
    else if (result.reason?.toLowerCase().includes('reconciliation') || result.reason?.toLowerCase().includes('unknown')) summary.unresolved++;
    else if (!result.skipped) summary.failed++;
    await advanceKeysetCursor(prisma, outboxCursor, row.paymentId);
  }
  summary.unresolved = Math.max(summary.unresolved, await prisma.paymentReceiptOutbox.count({ where: { status: 'UNKNOWN' } }));
  summary.failed = Math.max(summary.failed, await prisma.paymentReceiptOutbox.count({ where: { status: 'FAILED' } }));
  return summary;
}

export async function listUnresolvedPaymentReceipts(prisma: PrismaClient, gymId: string, take = 50) {
  return prisma.paymentReceiptOutbox.findMany({
    where: { payment: { is: { gymId } }, status: { in: ['UNKNOWN', 'PROCESSING'] } },
    select: { paymentId: true, status: true, providerStatus: true, providerMessageId: true,
      attemptCount: true, maxAttempts: true, leaseExpiresAt: true, updatedAt: true },
    orderBy: [{ updatedAt: 'asc' }, { paymentId: 'asc' }], take: Math.max(1, Math.min(50, Math.floor(take))),
  });
}

export async function summarizePaymentReceiptOutbox(prisma: PrismaClient, gymId: string) {
  const groups = await prisma.paymentReceiptOutbox.groupBy({
    by: ['status'], where: { payment: { is: { gymId } } }, _count: { _all: true },
  });
  return Object.fromEntries(groups.map(group => [group.status, group._count._all]));
}

export interface PaymentReceiptReconciliationInput {
  gymId: string; actorUserId: string; actorRole: string; paymentId: string;
  decision: 'confirmed_sent' | 'confirmed_not_sent'; evidence: string; providerMessageId?: string; now?: Date;
}
export async function reconcilePaymentReceiptOutbox(
  prisma: PrismaClient, input: PaymentReceiptReconciliationInput,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const evidence = input.evidence?.trim();
  if (!evidence || evidence.length < 8 || evidence.length > 500) return { ok: false, reason: 'Evidence must be between 8 and 500 characters' };
  if (input.decision === 'confirmed_sent' && !input.providerMessageId?.trim()) return { ok: false, reason: 'A provider message ID is required to confirm a send' };
  if (input.decision === 'confirmed_not_sent' && input.providerMessageId) return { ok: false, reason: 'A provider message ID conflicts with a not-sent decision' };
  const outbox = await prisma.paymentReceiptOutbox.findUnique({ where: { paymentId: input.paymentId }, include: { payment: { select: { gymId: true, memberId: true } } } });
  if (!outbox || outbox.payment.gymId !== input.gymId || outbox.status !== 'UNKNOWN') return { ok: false, reason: 'Receipt is not unresolved in this gym' };
  const now = input.now || new Date();
  if (now.getTime() - outbox.updatedAt.getTime() < 5 * 60_000) return { ok: false, reason: 'Receipt attempt is too fresh to reconcile safely' };
  const sent = input.decision === 'confirmed_sent';
  try {
    const saved = await prisma.$transaction(async tx => {
      if (input.providerMessageId) {
        const duplicate = await tx.message.findFirst({
          where: { providerMessageId: input.providerMessageId.trim(), id: { not: `PAYMENT_RECEIPT_${input.paymentId}` } },
          select: { id: true },
        });
        if (duplicate) return false;
      }
      const update = await tx.paymentReceiptOutbox.updateMany({
        where: { paymentId: input.paymentId, status: 'UNKNOWN', updatedAt: outbox.updatedAt },
        data: { status: sent ? 'SENT' : 'FAILED', providerStatus: sent ? 'operator_confirmed_sent' : 'operator_confirmed_not_sent',
          providerMessageId: input.providerMessageId || null, failureReason: sent ? null : 'Operator confirmed not sent', leaseExpiresAt: null },
      });
      if (update.count !== 1) return false;
      const messageUpdate = await tx.message.updateMany({ where: { id: `PAYMENT_RECEIPT_${input.paymentId}`, gymId: input.gymId, memberId: outbox.payment.memberId },
        data: { status: sent ? 'SENT' : 'FAILED', providerStatus: sent ? 'operator_confirmed_sent' : 'operator_confirmed_not_sent',
          providerMessageId: input.providerMessageId || null, ...(sent ? {} : { failureReason: 'Operator confirmed not sent' }) } });
      if (messageUpdate.count !== 1) throw new Error('Receipt message is missing or outside this gym');
      await tx.auditLog.create({ data: { actorUserId: input.actorUserId, actorRole: input.actorRole,
        action: sent ? 'PAYMENT_RECEIPT_CONFIRMED_SENT' : 'PAYMENT_RECEIPT_CONFIRMED_NOT_SENT',
        targetType: 'PaymentReceiptOutbox', targetId: input.paymentId, gymId: input.gymId,
        metadata: { evidence, reconciledAt: now.toISOString() } } });
      return true;
    }, { isolationLevel: 'Serializable' });
    return saved ? { ok: true } : { ok: false, reason: 'Receipt changed during reconciliation' };
  } catch {
    return { ok: false, reason: 'Receipt reconciliation could not be saved safely' };
  }
}
