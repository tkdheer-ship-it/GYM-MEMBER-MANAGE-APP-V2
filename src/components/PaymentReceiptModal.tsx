import React, { useEffect } from 'react';
import { Payment } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { formatHumanDate } from '../utils/dateUtils';
import { Button } from './Button';
import { Printer, X, CheckCircle2, Clock } from 'lucide-react';
import { classifyPayment } from '../utils/paymentClassification';

interface PaymentReceiptModalProps {
  payment: Payment | null;
  onClose: () => void;
}

export const PaymentReceiptModal: React.FC<PaymentReceiptModalProps> = ({ payment, onClose }) => {
  const { gym } = useAuth();

  // Prevent background scroll while receipt modal is open
  useEffect(() => {
    if (payment) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [payment]);

  // Close on Escape key press
  useEffect(() => {
    if (!payment) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [payment, onClose]);

  if (!payment) return null;

  const gymName = gym?.name?.trim() || 'Iron Paradise';
  const receiptNumber = `RCP-${payment.id.slice(-8).toUpperCase()}`;
  const memberName = payment.member?.name || 'Unknown Member';
  const memberPhone = payment.member?.phone || 'N/A';
  const formattedDate = formatHumanDate(payment.date);
  const formattedAmountReceived = `₹${payment.amount.toLocaleString('en-IN')}`;

  const cycle = payment.cycle;
  const hasCycle = Boolean(cycle);

  // 1. Plan Name (Historical Snapshot from cycle, or member's known plan, or data unavailable)
  const planDisplay = cycle?.planName || payment.member?.plan || 'Data unavailable';

  // 2. Membership Period (Use actual MembershipCycle dates when available)
  const membershipPeriodDisplay =
    cycle?.startDate && cycle?.expiryDate
      ? `${formatHumanDate(cycle.startDate)} — ${formatHumanDate(cycle.expiryDate)}`
      : 'Data unavailable';

  // 3. Payment For: Determine dynamically from cycle & payment context
  const {
    paymentFor,
    isDuePayment,
    previousBalance,
    remainingDue
  } = classifyPayment(payment);

  // 4. Financial Calculations
  const membershipFee = cycle?.planPrice ?? null;
  const membershipFeeDisplay = membershipFee !== null ? `₹${membershipFee.toLocaleString('en-IN')}` : 'Data unavailable';

  // Determine current pending due for this specific payment context
  let pendingDueAmount = 0;
  if (isDuePayment && remainingDue !== null) {
    pendingDueAmount = remainingDue;
  } else if (hasCycle && cycle) {
    pendingDueAmount = Math.max(0, cycle.planPrice - payment.amount);
  } else {
    pendingDueAmount = payment.member?.pending_dues ?? 0;
  }

  // 5. Payment Status
  const isPaidInFull = hasCycle ? pendingDueAmount === 0 : (payment.member?.pending_dues === 0);
  const financialStatus = isPaidInFull ? 'PAID IN FULL' : 'PARTIALLY PAID';

  // 6. Due Date
  const rawDueDate = cycle?.dueDate || payment.member?.due_date;
  const dueDateDisplay = rawDueDate ? formatHumanDate(rawDueDate) : 'Not Set';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div 
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6 bg-forest/30 backdrop-blur-sm animate-in fade-in duration-200 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div 
        id="payment-receipt-print-area"
        className="bg-paper border border-hairline w-full max-w-lg shadow-2xl relative overflow-hidden flex flex-col max-h-[94vh]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-heading"
      >
        {/* Modal Top Control Bar (Hidden in Print) */}
        <div className="flex items-center justify-between px-4 py-3 sm:px-6 border-b border-hairline bg-forest/5 no-print shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-widest text-grid">Receipt Preview</span>
            <span className="font-mono text-[10px] bg-forest/10 text-forest px-2 py-0.5 font-bold border border-forest/20">
              {receiptNumber}
            </span>
          </div>
          <button 
            type="button"
            onClick={onClose}
            className="text-grid hover:text-forest transition-colors p-2 -mr-1 cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
            title="Close Receipt"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Printable Receipt Paper Container (Scrollable on small screens, fully visible in print) */}
        <div className="p-4 sm:p-8 space-y-5 sm:space-y-6 text-forest overflow-y-auto flex-1">
          {/* 1. Receipt Header */}
          <div className="border-b border-hairline pb-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 text-center sm:text-left">
            <div>
              <h2 id="receipt-heading" className="font-display text-2xl font-bold uppercase tracking-tight text-forest">
                {gymName}
              </h2>
              <p className="font-mono text-xs uppercase tracking-widest text-grid mt-0.5">
                Payment Receipt
              </p>
            </div>
            <div className="sm:text-right flex flex-col sm:items-end items-center">
              <div 
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 border font-mono text-xs font-bold uppercase tracking-wider mb-1 ${
                  isPaidInFull
                    ? 'bg-forest/10 border-forest/30 text-forest'
                    : 'bg-amber-500/10 border-amber-500/40 text-amber-800'
                }`}
              >
                {isPaidInFull ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-forest" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-amber-700" />
                )}
                <span>{financialStatus}</span>
              </div>
              <span className="font-mono text-[11px] text-grid">
                Receipt No: <strong className="text-forest font-mono">{receiptNumber}</strong>
              </span>
            </div>
          </div>

          {/* Member Contact Information */}
          <div className="grid grid-cols-2 gap-4 text-xs border-b border-hairline/60 pb-4">
            <div className="space-y-0.5">
              <span className="block font-mono text-[10px] uppercase text-grid">Member Name</span>
              <p className="font-semibold text-sm text-forest">{memberName}</p>
            </div>
            <div className="space-y-0.5">
              <span className="block font-mono text-[10px] uppercase text-grid">Contact Phone</span>
              <p className="font-mono text-forest">{memberPhone}</p>
            </div>
          </div>

          {/* 2. Membership Details Section */}
          <div className="border border-hairline bg-paper/50 p-3.5 space-y-2.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-grid border-b border-hairline pb-1 font-semibold">
              Membership Details
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="space-y-0.5">
                <span className="block font-mono text-[10px] uppercase text-grid">Plan</span>
                <p className="font-semibold text-forest">{planDisplay}</p>
              </div>
              <div className="space-y-0.5">
                <span className="block font-mono text-[10px] uppercase text-grid">Payment For</span>
                <span className="inline-block font-mono text-[11px] font-semibold text-forest">
                  {paymentFor}
                </span>
              </div>
              <div className="col-span-2 sm:col-span-1 space-y-0.5">
                <span className="block font-mono text-[10px] uppercase text-grid">Membership Period</span>
                <p className="font-mono text-[11px] text-forest">
                  {membershipPeriodDisplay}
                </p>
              </div>
            </div>
          </div>

          {/* 3. Financial Breakdown Section */}
          <div className="border border-hairline">
            <div className="bg-forest/5 px-4 py-2 border-b border-hairline grid grid-cols-3 font-mono text-[10px] uppercase tracking-wider text-grid">
              <span className="col-span-2">Financial Breakdown</span>
              <span className="text-right">Amount</span>
            </div>

            {/* Standalone Due Payment Case */}
            {isDuePayment && previousBalance !== null && remainingDue !== null ? (
              <>
                <div className="px-4 py-2.5 border-b border-hairline/60 grid grid-cols-3 text-xs items-center">
                  <span className="col-span-2 text-grid">Previous Balance</span>
                  <span className="text-right font-mono font-medium text-forest">
                    ₹{previousBalance.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="px-4 py-3 bg-forest/5 grid grid-cols-3 text-xs items-center font-semibold">
                  <span className="col-span-2 text-forest uppercase font-bold">Amount Received</span>
                  <span className="text-right font-mono text-sm font-bold text-forest">
                    {formattedAmountReceived}
                  </span>
                </div>
                <div className="px-4 py-2.5 border-t border-hairline grid grid-cols-3 text-xs items-center">
                  <span className="col-span-2 text-grid">Remaining Due</span>
                  <span 
                    className={`text-right font-mono font-bold ${
                      remainingDue > 0 ? 'text-coral' : 'text-forest'
                    }`}
                  >
                    ₹{remainingDue.toLocaleString('en-IN')}
                  </span>
                </div>
              </>
            ) : hasCycle ? (
              /* Standard Membership / Renewal Payment Case */
              <>
                <div className="px-4 py-2.5 border-b border-hairline/60 grid grid-cols-3 text-xs items-center">
                  <span className="col-span-2 text-grid">Membership Fee</span>
                  <span className="text-right font-mono font-medium text-forest">
                    {membershipFeeDisplay}
                  </span>
                </div>
                <div className="px-4 py-3 bg-forest/5 grid grid-cols-3 text-xs items-center font-semibold">
                  <span className="col-span-2 text-forest uppercase font-bold">Amount Received</span>
                  <span className="text-right font-mono text-sm font-bold text-forest">
                    {formattedAmountReceived}
                  </span>
                </div>
                <div className="px-4 py-2.5 border-t border-hairline grid grid-cols-3 text-xs items-center">
                  <span className="col-span-2 text-grid">Pending Due</span>
                  <span 
                    className={`text-right font-mono font-bold ${
                      pendingDueAmount > 0 ? 'text-coral' : 'text-forest'
                    }`}
                  >
                    ₹{pendingDueAmount.toLocaleString('en-IN')}
                  </span>
                </div>
              </>
            ) : (
              /* Legacy Payment Case (No cycle available: do not fabricate fee or period) */
              <>
                <div className="px-4 py-2.5 border-b border-hairline/60 grid grid-cols-3 text-xs items-center">
                  <div className="col-span-2 space-y-0.5">
                    <span className="text-grid">Membership Fee</span>
                    <p className="text-[10px] text-grid/70 font-mono">Historical cycle record unavailable</p>
                  </div>
                  <span className="text-right font-mono text-grid">Data unavailable</span>
                </div>
                <div className="px-4 py-3 bg-forest/5 grid grid-cols-3 text-xs items-center font-semibold">
                  <span className="col-span-2 text-forest uppercase font-bold">Amount Received</span>
                  <span className="text-right font-mono text-sm font-bold text-forest">
                    {formattedAmountReceived}
                  </span>
                </div>
                {payment.member?.pending_dues !== undefined && (
                  <div className="px-4 py-2.5 border-t border-hairline grid grid-cols-3 text-xs items-center">
                    <span className="col-span-2 text-grid">Current Outstanding Dues</span>
                    <span 
                      className={`text-right font-mono font-bold ${
                        payment.member.pending_dues > 0 ? 'text-coral' : 'text-forest'
                      }`}
                    >
                      ₹{payment.member.pending_dues.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 4. Due Date (Displayed when pending due > 0) */}
          {pendingDueAmount > 0 && (
            <div className="p-3 bg-coral/5 border border-coral/30 flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 font-mono text-coral font-semibold">
                <Clock className="w-3.5 h-3.5" />
                <span className="uppercase tracking-wider">Due Date:</span>
              </div>
              <span className="font-mono font-bold text-coral text-sm">
                {dueDateDisplay}
              </span>
            </div>
          )}

          {/* Transaction Metadata Footer Grid */}
          <div className="grid grid-cols-2 gap-3 text-xs border-t border-hairline/80 pt-4">
            <div className="space-y-0.5">
              <span className="block font-mono text-[10px] uppercase text-grid">Payment Mode</span>
              <p className="font-mono text-forest font-semibold">{payment.mode}</p>
            </div>
            <div className="space-y-0.5">
              <span className="block font-mono text-[10px] uppercase text-grid">Payment Date</span>
              <p className="font-mono text-forest">{formattedDate}</p>
            </div>
            <div className="col-span-2 space-y-0.5 pt-1">
              <span className="block font-mono text-[10px] uppercase text-grid">Transaction ID</span>
              <p className="font-mono text-[11px] text-grid select-all break-all">{payment.id}</p>
            </div>
          </div>

          {/* Receipt Computer-Generated Notice */}
          <div className="pt-2 text-center text-[10px] font-mono text-grid border-t border-hairline/60">
            <p>This is a computer-generated payment receipt.</p>
            <p className="mt-0.5 text-grid/70">{gymName} • Thank you for your payment!</p>
          </div>
        </div>

        {/* Action Buttons (Hidden in Print) */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-hairline bg-forest/5 no-print shrink-0">
          <Button 
            type="button" 
            variant="outline" 
            onClick={onClose}
            className="!px-4 !py-2 cursor-pointer"
          >
            Close
          </Button>
          <Button 
            type="button" 
            variant="default" 
            onClick={handlePrint}
            className="!px-5 !py-2 flex items-center gap-2 cursor-pointer !bg-forest text-paper"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Receipt</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
