import type { PrismaClient } from '@prisma/client';
import { calendarDateInZone, expiryStage } from './notificationScheduling';
import { executeExpiryReminder } from './expiryDispatcher';
import { executePendingDuesReminder } from './pendingDuesDispatcher';
import type { WhatsAppProviderTransport } from './types';
import { productionProviderTransport } from './providerTransport';
import { advanceKeysetCursor, readKeysetPage } from '../jobs/keysetPagination';

type Kind = '7-day' | '3-day' | 'expired' | 'pending-dues';
type Counts = { sent: number; skipped: number; unresolved: number; failed: number };
const MAX_CANDIDATES_PER_KIND = 100;

/**
 * Run the member-notification workflow with an explicitly supplied provider.
 * This runner is not connected to a production route or scheduled job.
 */
export async function runMemberNotificationEvaluation(
  prisma: PrismaClient, gymId: string, now: Date, timeZone: string,
  transport: WhatsAppProviderTransport = productionProviderTransport
): Promise<Record<Kind, Counts> & { candidatesLimited: boolean }> {
  const counts: Record<Kind, Counts> = {
    '7-day': { sent: 0, skipped: 0, unresolved: 0, failed: 0 },
    '3-day': { sent: 0, skipped: 0, unresolved: 0, failed: 0 },
    expired: { sent: 0, skipped: 0, unresolved: 0, failed: 0 },
    'pending-dues': { sent: 0, skipped: 0, unresolved: 0, failed: 0 }
  };
  const today = calendarDateInZone(now, timeZone);
  const shift = (days: number) => new Date(Date.parse(today + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
  const cycleCursor = `member-notifications:expiry:${gymId}`;
  const debtorCursor = `member-notifications:debtors:${gymId}`;
  const [cyclePage, debtorPage] = await Promise.all([
    readKeysetPage(prisma, cycleCursor, MAX_CANDIDATES_PER_KIND,
      (after, take) => prisma.membershipCycle.findMany({
        where: {
          gymId, member: { is: { archivedAt: null } }, expiryDate: { gte: shift(-3), lte: shift(7) },
          ...(after ? { id: { gt: after } } : {}),
        },
        select: { id: true, memberId: true, expiryDate: true, cycleNumber: true },
        orderBy: { id: 'asc' }, take,
      })),
    readKeysetPage(prisma, debtorCursor, MAX_CANDIDATES_PER_KIND,
      (after, take) => prisma.member.findMany({
        where: { gymId, archivedAt: null, pending_dues: { gt: 0 }, ...(after ? { id: { gt: after } } : {}) },
        select: { id: true }, orderBy: { id: 'asc' }, take,
      })),
  ]);
  const candidatesLimited = cyclePage.hasMore || debtorPage.hasMore;
  for (const cycle of cyclePage.items) {
    const stage = expiryStage(cycle.expiryDate.slice(0, 10), today);
    if (!stage) {
      await advanceKeysetCursor(prisma, cycleCursor, cycle.id);
      continue;
    }
    try {
      const result = await executeExpiryReminder(prisma, {
        gymId, memberId: cycle.memberId, cycleId: cycle.id, stage, now, timeZone
      }, transport);
      counts[stage][result.outcome]++;
    } catch {
      // An unexpected database failure is not evidence that nothing was sent.
      counts[stage].unresolved++;
    } finally {
      await advanceKeysetCursor(prisma, cycleCursor, cycle.id);
    }
  }
  for (const member of debtorPage.items) {
    try {
      const result = await executePendingDuesReminder(prisma, { gymId, memberId: member.id, now }, transport);
      counts['pending-dues'][result.outcome]++;
    } catch {
      counts['pending-dues'].unresolved++;
    } finally {
      await advanceKeysetCursor(prisma, debtorCursor, member.id);
    }
  }
  return { ...counts, candidatesLimited };
}
