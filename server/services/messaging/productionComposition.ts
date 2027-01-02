import type { PrismaClient } from '@prisma/client';
import { createMessagingService } from './messagingService';
import { productionProviderTransport } from './providerTransport';
import { runMemberNotificationEvaluation } from './memberNotificationRunner';
import { executeExpiryReminder, type ExpiryExecutionInput } from './expiryDispatcher';
import { executePendingDuesReminder, type PendingDuesInput } from './pendingDuesDispatcher';
import { dispatchPaymentReceipt, recoverPaymentReceiptOutbox } from './paymentReceiptService';
import { evaluateReactivationForAllEnabledGyms, processReactivationForCycle } from './reactivationService';

/** Production composition has no provider parameter and always selects the guarded Meta transport. */
export function composeProductionMessaging(prisma: PrismaClient) {
  return createMessagingService(prisma, productionProviderTransport);
}

/** Production automation graph; the transport is fixed and never request-selectable. */
export function composeProductionAutomations(prisma: PrismaClient) {
  return Object.freeze({
    transport: productionProviderTransport,
    executeExpiryReminder: (input: ExpiryExecutionInput) => executeExpiryReminder(prisma, input, productionProviderTransport),
    executePendingDuesReminder: (input: PendingDuesInput) => executePendingDuesReminder(prisma, input, productionProviderTransport),
    runMemberNotifications: (gymId: string, now: Date, timeZone: string) =>
      runMemberNotificationEvaluation(prisma, gymId, now, timeZone, productionProviderTransport),
    dispatchPaymentReceipt: (paymentId: string, gymId: string) =>
      dispatchPaymentReceipt({ paymentId, gymId, prisma, transport: productionProviderTransport }),
    recoverPaymentReceipts: (take = 50) => recoverPaymentReceiptOutbox(prisma, { take, transport: productionProviderTransport }),
    processReactivation: (cycleId: string, gymId: string, asOfDate?: string) =>
      processReactivationForCycle({ cycleId, gymId, asOfDate, prisma, transport: productionProviderTransport }),
    evaluateReactivation: (asOfDate?: string) =>
      evaluateReactivationForAllEnabledGyms({ asOfDate, prisma, transport: productionProviderTransport }),
  });
}

export { productionProviderTransport };
