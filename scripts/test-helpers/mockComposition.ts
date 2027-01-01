import type { PrismaClient } from '@prisma/client';
import { createMessagingService } from '../../server/services/messaging/messagingService';
import type { MetaProviderResult } from '../../server/services/messaging/types';
import { createCannedMockProvider } from './mockProviderTransport';
import { runMemberNotificationEvaluation } from '../../server/services/messaging/memberNotificationRunner';
import { executeExpiryReminder, type ExpiryExecutionInput } from '../../server/services/messaging/expiryDispatcher';
import { executePendingDuesReminder, type PendingDuesInput } from '../../server/services/messaging/pendingDuesDispatcher';
import { dispatchPaymentReceipt, recoverPaymentReceiptOutbox } from '../../server/services/messaging/paymentReceiptService';
import { evaluateReactivationForAllEnabledGyms, processReactivationForCycle } from '../../server/services/messaging/reactivationService';

/** Test-only composition: same production orchestration, canned non-network transport. */
export function composeMockMessaging(prisma: PrismaClient, ...outcomes: MetaProviderResult[]) {
  const transport = createCannedMockProvider(...outcomes);
  return Object.freeze({
    transport,
    messaging: createMessagingService(prisma, transport),
    executeExpiryReminder: (input: ExpiryExecutionInput) => executeExpiryReminder(prisma, input, transport),
    executePendingDuesReminder: (input: PendingDuesInput) => executePendingDuesReminder(prisma, input, transport),
    runMemberNotifications: (gymId: string, now: Date, timeZone: string) =>
      runMemberNotificationEvaluation(prisma, gymId, now, timeZone, transport),
    dispatchPaymentReceipt: (paymentId: string, gymId: string) =>
      dispatchPaymentReceipt({ paymentId, gymId, prisma, transport }),
    recoverPaymentReceipts: (take = 50) => recoverPaymentReceiptOutbox(prisma, { take, transport }),
    processReactivation: (cycleId: string, gymId: string, asOfDate?: string) =>
      processReactivationForCycle({ cycleId, gymId, asOfDate, prisma, transport }),
    evaluateReactivation: (asOfDate?: string) =>
      evaluateReactivationForAllEnabledGyms({ asOfDate, prisma, transport }),
  });
}
