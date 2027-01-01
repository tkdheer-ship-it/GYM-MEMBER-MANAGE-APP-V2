import type { PrismaClient } from '@prisma/client';
import { executeReservedTemplate } from './reservedTemplateExecution';
import { reserveExpiryIntent } from './expiryReservation';
import { calendarDateInZone, expiryStage, type ExpiryStage } from './notificationScheduling';
import type { WhatsAppProviderTransport } from './types';
import { productionProviderTransport } from './providerTransport';
import { isProviderTransportPermitted } from './providerTransport';

export interface ExpiryExecutionInput {
  gymId: string;
  memberId: string;
  cycleId: string;
  stage: ExpiryStage;
  timeZone: string;
  now: Date;
}

export interface ExpiryExecutionResult {
  outcome: 'sent' | 'skipped' | 'unresolved' | 'failed';
  reason?: string;
  dispatchId?: string;
  messageId?: string;
}

const templateNames: Record<ExpiryStage, string> = {
  '7-day': 'gym_expiry_7_day_reminder',
  '3-day': 'gym_expiry_3_day_reminder',
  expired: 'gym_membership_expired_reminder'
};

function displayDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(day)} ${months[Number(month) - 1]} ${year}`;
}

/**
 * Execute one reserved expiry notification using an explicitly supplied provider.
 * No scheduler or HTTP route calls this service. Tests supply a mock provider.
 */
export async function executeExpiryReminder(
  prisma: PrismaClient, input: ExpiryExecutionInput, transport: WhatsAppProviderTransport = productionProviderTransport
): Promise<ExpiryExecutionResult> {
  if (!isProviderTransportPermitted(transport)) {
    return { outcome: 'skipped', reason: 'WhatsApp live sending or shared provider is disabled' };
  }
  const config = await prisma.reminderConfig.findUnique({
    where: { gymId_type: { gymId: input.gymId, type: input.stage } }
  });
  if (!config?.is_active) return { outcome: 'skipped', reason: 'Reminder is not enabled' };

  const [cycle, gym] = await Promise.all([
    prisma.membershipCycle.findFirst({
      where: { id: input.cycleId, gymId: input.gymId, memberId: input.memberId },
      select: { expiryDate: true, planName: true, planPrice: true, member: { select: { name: true } } }
    }),
    prisma.gym.findUnique({ where: { id: input.gymId }, select: { name: true, phone: true } })
  ]);
  if (!cycle || !gym) return { outcome: 'skipped', reason: 'Cycle or gym not found' };
  if (expiryStage(cycle.expiryDate.slice(0, 10), calendarDateInZone(input.now, input.timeZone)) !== input.stage) {
    return { outcome: 'skipped', reason: 'Reminder stage is no longer due' };
  }
  if (input.stage !== '7-day' && cycle.planPrice <= 0) {
    return { outcome: 'skipped', reason: 'Renewal fee is unavailable' };
  }
  if (input.stage === '3-day' && !gym.phone?.trim()) {
    return { outcome: 'skipped', reason: 'Gym contact is unavailable' };
  }
  const parameters = [
    cycle.member.name, gym.name, cycle.planName || 'Standard', displayDate(cycle.expiryDate)
  ];
  if (input.stage !== '7-day') parameters.push(String(cycle.planPrice));
  if (input.stage === '3-day') parameters.push(gym.phone!.trim());

  const reservation = await reserveExpiryIntent(prisma, input);
  if ('reason' in reservation) return { outcome: 'skipped', reason: reservation.reason };

  return executeReservedTemplate(prisma, {
    gymId: input.gymId, memberId: input.memberId, dispatchId: reservation.dispatchId, attemptCount: reservation.attemptCount,
    type: input.stage, templateName: templateNames[input.stage], bodyParameters: parameters, now: input.now
  }, transport);
}
