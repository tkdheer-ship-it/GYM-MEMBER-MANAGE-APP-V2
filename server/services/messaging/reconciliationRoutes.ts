import express, { type Request, type RequestHandler, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { listUnresolvedDispatches, reconcileUnknownDispatch } from './dispatchReconciliation';
import { backfillPendingPaymentReceiptMessageTraces, listUnresolvedPaymentReceipts, reconcilePaymentReceiptOutbox, summarizePaymentReceiptOutbox } from './paymentReceiptService';

const PRIVILEGED_ROLES = new Set(['admin', 'owner', 'super_admin']);

function authorized(req: Request, res: Response): boolean {
  if (!req.user?.gymId) {
    res.status(403).json({ error: 'Gym membership is required' });
    return false;
  }
  if (!PRIVILEGED_ROLES.has(req.user.role)) {
    res.status(403).json({ error: 'Gym administrator role is required' });
    return false;
  }
  return true;
}

function parseDecision(body: any): { decision: 'confirmed_sent' | 'confirmed_not_sent'; evidence: string; providerMessageId?: string } | null {
  const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      keys.some(key => !['decision', 'evidence', 'providerMessageId'].includes(key)) ||
      !['confirmed_sent', 'confirmed_not_sent'].includes(body.decision) ||
      typeof body.evidence !== 'string' ||
      (body.providerMessageId !== undefined && typeof body.providerMessageId !== 'string')) return null;
  return { decision: body.decision, evidence: body.evidence, providerMessageId: body.providerMessageId };
}

export function createWhatsAppReconciliationRouter(
  prisma: PrismaClient,
  authenticateToken: RequestHandler,
) {
  const router = express.Router();
  router.get('/unresolved-dispatches', authenticateToken, async (req, res) => {
    if (!authorized(req, res)) return;
    const take = req.query.take === undefined ? 50 : Number(req.query.take);
    if (!Number.isInteger(take) || take < 1 || take > 50) return res.status(400).json({ error: 'take must be an integer from 1 to 50' });
    try {
      const dispatches = await listUnresolvedDispatches(prisma, req.user.gymId, take);
      return res.json({ count: dispatches.length, dispatches: dispatches.map(item => ({
        id: item.id, cycleId: item.cycleId, reminderType: item.reminderType, templateName: item.templateName,
        status: item.status, providerStatus: item.providerStatus, hasProviderMessageId: Boolean(item.providerMessageId),
        attemptCount: item.attemptCount, maxAttempts: item.maxAttempts, createdAt: item.createdAt,
        lastAttemptAt: item.lastAttemptAt, hasLinkedMessage: Boolean(item.messageId),
      })) });
    } catch {
      return res.status(500).json({ error: 'Unable to inspect unresolved dispatches' });
    }
  });

  router.post('/dispatches/:dispatchId/reconcile', authenticateToken, async (req, res) => {
    if (!authorized(req, res)) return;
    const decision = parseDecision(req.body);
    if (!decision) return res.status(400).json({ error: 'A valid decision and evidence are required' });
    try {
      const result = await reconcileUnknownDispatch(prisma, {
        gymId: req.user.gymId, actorUserId: req.user.id, actorRole: req.user.role,
        dispatchId: req.params.dispatchId, ...decision,
      });
      if ('reason' in result) return res.status(409).json({ error: result.reason });
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Unable to reconcile dispatch' });
    }
  });

  router.get('/unresolved-payment-receipts', authenticateToken, async (req, res) => {
    if (!authorized(req, res)) return;
    const take = req.query.take === undefined ? 50 : Number(req.query.take);
    if (!Number.isInteger(take) || take < 1 || take > 50) return res.status(400).json({ error: 'take must be an integer from 1 to 50' });
    try {
      await backfillPendingPaymentReceiptMessageTraces(prisma, req.user.gymId, take);
      const receipts = await listUnresolvedPaymentReceipts(prisma, req.user.gymId, take);
      return res.json({ count: receipts.length, receipts: receipts.map(item => ({
        paymentId: item.paymentId, status: item.status, providerStatus: item.providerStatus,
        hasProviderMessageId: Boolean(item.providerMessageId), attemptCount: item.attemptCount,
        maxAttempts: item.maxAttempts, leaseExpiresAt: item.leaseExpiresAt, updatedAt: item.updatedAt,
      })) });
    } catch {
      return res.status(500).json({ error: 'Unable to inspect unresolved payment receipts' });
    }
  });

  router.get('/payment-receipt-summary', authenticateToken, async (req, res) => {
    if (!authorized(req, res)) return;
    try {
      await backfillPendingPaymentReceiptMessageTraces(prisma, req.user.gymId, 50);
      const statuses = await summarizePaymentReceiptOutbox(prisma, req.user.gymId);
      return res.json({ statuses });
    } catch {
      return res.status(500).json({ error: 'Unable to load payment receipt summary' });
    }
  });

  router.post('/payment-receipts/:paymentId/reconcile', authenticateToken, async (req, res) => {
    if (!authorized(req, res)) return;
    const decision = parseDecision(req.body);
    if (!decision) return res.status(400).json({ error: 'A valid decision and evidence are required' });
    try {
      const result = await reconcilePaymentReceiptOutbox(prisma, {
        gymId: req.user.gymId, actorUserId: req.user.id, actorRole: req.user.role,
        paymentId: req.params.paymentId, ...decision,
      });
      if ('reason' in result) return res.status(409).json({ error: result.reason });
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Unable to reconcile payment receipt' });
    }
  });
  return router;
}
