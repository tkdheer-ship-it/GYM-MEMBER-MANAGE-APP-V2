import { Payment } from '../types';

export type PaymentForType =
  | 'New Membership'
  | 'Membership Renewal'
  | 'Due Payment'
  | 'Membership Payment';

export type PaymentForDisplay =
  | 'NEW MEMBERSHIP'
  | 'MEMBERSHIP RENEWAL'
  | 'DUE PAYMENT'
  | 'MEMBERSHIP PAYMENT';

export interface PaymentClassificationInput {
  id: string;
  amount: number;
  date?: string;
  createdAt?: string | Date;
  cycle?: {
    planPrice: number;
    cycleNumber: number;
    payments?: Array<{
      id: string;
      amount: number;
      createdAt?: string | Date;
      date?: string;
    }>;
  } | null;
  [key: string]: any;
}

export interface PaymentClassificationResult {
  paymentFor: PaymentForType;
  displayUpper: PaymentForDisplay;
  isDuePayment: boolean;
  previousBalance: number | null;
  remainingDue: number | null;
}

/**
 * Derives the payment purpose dynamically using historical MembershipCycle
 * relationships consistent with the receipt logic.
 * 
 * Rules:
 * 1. If payment has a MembershipCycle:
 *    - Check chronological order of payments within the cycle.
 *    - If subsequent payment (index > 0): 'Due Payment' ('DUE PAYMENT')
 *    - If first payment (index === 0):
 *        - If cycleNumber === 1: 'New Membership' ('NEW MEMBERSHIP')
 *        - If cycleNumber > 1: 'Membership Renewal' ('MEMBERSHIP RENEWAL')
 * 2. If payment has no cycle (legacy payment where purpose cannot be reliably determined):
 *    - Safe fallback: 'Membership Payment' ('MEMBERSHIP PAYMENT')
 */
export function classifyPayment(payment: PaymentClassificationInput): PaymentClassificationResult {
  const cycle = payment.cycle;
  const hasCycle = Boolean(cycle);

  let paymentFor: PaymentForType = 'Membership Payment';
  let isDuePayment = false;
  let previousBalance: number | null = null;
  let remainingDue: number | null = null;

  if (hasCycle && cycle) {
    const cyclePayments = cycle.payments ? [...cycle.payments] : [];
    // Sort payments chronologically by createdAt or date
    cyclePayments.sort((a, b) => {
      const timeA = new Date(a.createdAt || a.date).getTime();
      const timeB = new Date(b.createdAt || b.date).getTime();
      return timeA - timeB;
    });

    const paymentIndex = cyclePayments.findIndex((p) => p.id === payment.id);

    if (paymentIndex > 0) {
      // Subsequent payment against this cycle -> Due Payment
      isDuePayment = true;
      paymentFor = 'Due Payment';

      // Calculate prior payments made before this payment
      const priorPayments = cyclePayments.slice(0, paymentIndex);
      const priorPaidSum = priorPayments.reduce((sum, p) => sum + p.amount, 0);
      previousBalance = Math.max(0, cycle.planPrice - priorPaidSum);
      remainingDue = Math.max(0, previousBalance - payment.amount);
    } else {
      // First payment for this cycle
      if (cycle.cycleNumber === 1) {
        paymentFor = 'New Membership';
      } else {
        paymentFor = 'Membership Renewal';
      }
    }
  } else {
    // Legacy payment without cycle
    paymentFor = 'Membership Payment';
  }

  const displayUpperMap: Record<PaymentForType, PaymentForDisplay> = {
    'New Membership': 'NEW MEMBERSHIP',
    'Membership Renewal': 'MEMBERSHIP RENEWAL',
    'Due Payment': 'DUE PAYMENT',
    'Membership Payment': 'MEMBERSHIP PAYMENT'
  };

  return {
    paymentFor,
    displayUpper: displayUpperMap[paymentFor],
    isDuePayment,
    previousBalance,
    remainingDue
  };
}
