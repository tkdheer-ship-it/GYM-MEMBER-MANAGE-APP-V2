import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Member, MembershipPlan } from '../types';
import { Button } from './Button';
import { getLocalTodayString, formatDisplayDate } from '../utils/dateUtils';

export interface RenewalEligibility {
  memberId: string;
  hasCycles: boolean;
  cycleCount: number;
  isLegacy: boolean;
  pendingDues: number;
  eligible: boolean;
  requiresManualReview: boolean;
  reason: string | null;
}

interface RenewalModalProps {
  member: Member | null;
  onClose: () => void;
  onSuccess?: () => void;
  membershipPlans?: MembershipPlan[];
}

const getPlanPrice = (planName: string, plans: MembershipPlan[]): number | null => {
  const norm = planName.toLowerCase().trim();
  const found = plans.find(p => p.name.toLowerCase().trim() === norm);
  return found !== undefined ? found.price : null;
};

const formatDateDisplay = (dateStr: string) => {
  if (!dateStr) return '—';
  return formatDisplayDate(dateStr);
};

const calculatePreviewExpiryDate = (currentExpiry: string, plan: string): string => {
  const todayStr = getLocalTodayString();
  const baseDateStr = currentExpiry > todayStr ? currentExpiry : todayStr;
  const match = baseDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  let addedMonths = 1;
  if (plan === 'Quarterly') addedMonths = 3;
  else if (plan === 'Half-Yearly') addedMonths = 6;
  else if (plan === 'Annual') addedMonths = 12;

  const totalMonths = month - 1 + addedMonths;
  const newYear = year + Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;

  const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  const daysInMonth = [31, isLeapYear(newYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDays = daysInMonth[newMonth - 1];
  const newDay = Math.min(day, maxDays);

  return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
};

export const RenewalModal: React.FC<RenewalModalProps> = ({
  member,
  onClose,
  onSuccess,
  membershipPlans = []
}) => {
  const navigate = useNavigate();

  const [renewalEligibility, setRenewalEligibility] = useState<RenewalEligibility | null>(null);
  const [isEligibilityChecking, setIsEligibilityChecking] = useState<boolean>(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [renewPlan, setRenewPlan] = useState<string>('Monthly');
  const [renewFeeInput, setRenewFeeInput] = useState<string>('');
  const [renewDuesEnabled, setRenewDuesEnabled] = useState<boolean>(false);
  const [renewPaidInput, setRenewPaidInput] = useState<string>('0');
  const [renewDueDate, setRenewDueDate] = useState<string>('');
  const [renewPaymentMode, setRenewPaymentMode] = useState<string>('Cash');
  const [renewIdempotencyKey, setRenewIdempotencyKey] = useState<string>('');
  const [renewError, setRenewError] = useState<string | null>(null);
  const [isRenewSubmitting, setIsRenewSubmitting] = useState<boolean>(false);

  // Initialize and check eligibility whenever member opens
  useEffect(() => {
    if (!member) {
      setRenewalEligibility(null);
      return;
    }

    const currentPlan = member.plan || 'Monthly';
    setRenewPlan(currentPlan);

    const price = getPlanPrice(currentPlan, membershipPlans);
    if (price !== null) {
      setRenewFeeInput(String(price));
    } else {
      setRenewFeeInput('');
    }

    setRenewDuesEnabled(false);
    setRenewPaidInput('');
    setRenewPaymentMode('Cash');
    setRenewDueDate(member.due_date || '');
    setRenewError(null);
    setIsRenewSubmitting(false);

    // Fresh idempotency key
    const freshIdempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
    setRenewIdempotencyKey(freshIdempotencyKey);

    // Fetch eligibility
    let isCancelled = false;
    setIsEligibilityChecking(true);
    setEligibilityError(null);
    setRenewalEligibility(null);

    const checkEligibility = async () => {
      try {
        const response = await fetch(`/api/members/${member.id}/renewal-eligibility`, {
          credentials: 'include'
        });
        if (isCancelled) return;
        if (response.ok) {
          const eligibilityData: RenewalEligibility = await response.json();
          setRenewalEligibility(eligibilityData);
        } else {
          const errData = await response.json().catch(() => ({}));
          setEligibilityError(errData.error || 'Failed to verify renewal eligibility');
        }
      } catch (err) {
        if (!isCancelled) {
          console.error('Error fetching renewal eligibility:', err);
          setEligibilityError('Network error while checking renewal eligibility');
        }
      } finally {
        if (!isCancelled) {
          setIsEligibilityChecking(false);
        }
      }
    };

    checkEligibility();

    return () => {
      isCancelled = true;
    };
  }, [member?.id]);

  // Lock body scroll while open
  useEffect(() => {
    if (member) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [member]);

  if (!member) return null;

  const handleRenewPlanChange = (newPlan: string) => {
    setRenewPlan(newPlan);
    const price = getPlanPrice(newPlan, membershipPlans);
    if (price !== null) {
      setRenewFeeInput(String(price));
    }
  };

  const handleRenew = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!member || isRenewSubmitting) return;
    setRenewError(null);

    // Block submission if eligibility check is loading or failed
    if (isEligibilityChecking) {
      setRenewError('Please wait while renewal eligibility is being verified.');
      return;
    }
    if (eligibilityError || !renewalEligibility) {
      setRenewError(eligibilityError || 'Renewal eligibility could not be verified. Submission disabled.');
      return;
    }

    // Block submission if legacy member with unverified old dues requires manual review
    if (renewalEligibility.requiresManualReview) {
      setRenewError(
        `Manual review required: Member has pre-existing unverified outstanding dues of ₹${member.pending_dues.toLocaleString('en-IN')} from before the MembershipCycle system. Outstanding dues must be reconciled before renewal.`
      );
      return;
    }

    // Validate Membership Fee
    if (!renewFeeInput.trim()) {
      setRenewError('Membership fee is required.');
      return;
    }
    const feeVal = Number(renewFeeInput);
    if (isNaN(feeVal) || !Number.isInteger(feeVal) || feeVal < 0) {
      setRenewError('Membership fee must be a non-negative integer.');
      return;
    }

    let amountPaidVal = feeVal;
    if (renewDuesEnabled) {
      if (!renewPaidInput.trim()) {
        setRenewError('Amount paid now is required when dues is ON.');
        return;
      }
      amountPaidVal = Number(renewPaidInput);
      if (isNaN(amountPaidVal) || !Number.isInteger(amountPaidVal) || amountPaidVal < 0) {
        setRenewError('Amount paid must be a non-negative integer.');
        return;
      }
      if (amountPaidVal > feeVal) {
        setRenewError(`Amount paid cannot exceed the renewal fee (₹${feeVal.toLocaleString('en-IN')}).`);
        return;
      }
    }

    if (amountPaidVal > 0) {
      if (!renewPaymentMode || !['Cash', 'UPI', 'Card'].includes(renewPaymentMode)) {
        setRenewError('Payment mode is required for payments greater than ₹0.');
        return;
      }
    }

    const newCycleBalanceDue = Math.max(0, feeVal - amountPaidVal);
    let finalRenewDueDate: string | null = null;
    if (newCycleBalanceDue > 0 || (member.pending_dues > 0 && renewDueDate.trim())) {
      finalRenewDueDate = renewDueDate.trim() ? renewDueDate.trim() : null;
    } else {
      finalRenewDueDate = null;
    }

    setIsRenewSubmitting(true);
    const renewalDate = getLocalTodayString();

    try {
      const requestHeaders: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (renewIdempotencyKey) {
        requestHeaders['X-Idempotency-Key'] = renewIdempotencyKey;
      }

      const response = await fetch(`/api/members/${member.id}/renew`, {
        credentials: 'include',
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify({
          plan: renewPlan,
          membership_fee: feeVal,
          dues_enabled: renewDuesEnabled,
          amount_paid: amountPaidVal,
          payment_mode: amountPaidVal > 0 ? renewPaymentMode : undefined,
          renewal_date: renewalDate,
          original_expiry_date: member.expiry_date,
          original_pending_dues: member.pending_dues,
          due_date: finalRenewDueDate
        })
      });

      if (!response.ok) {
        let errorMsg = 'Failed to renew membership';
        try {
          const errData = await response.json();
          if (errData.error) errorMsg = errData.error;
        } catch (_) {}

        if (response.status === 409) {
          setRenewError(errorMsg);
          onSuccess?.();
          return;
        }
        throw new Error(errorMsg);
      }

      onSuccess?.();
      onClose();
    } catch (err) {
      setRenewError(err instanceof Error ? err.message : 'Failed to renew membership');
    } finally {
      setIsRenewSubmitting(false);
    }
  };

  const renewFeeNum = Number(renewFeeInput);
  const renewPaidNum = renewDuesEnabled ? Number(renewPaidInput) : renewFeeNum;
  const newCycleDue = Math.max(0, (isNaN(renewFeeNum) ? 0 : renewFeeNum) - (isNaN(renewPaidNum) ? 0 : renewPaidNum));
  const previousDues = member.pending_dues || 0;
  const totalOutstandingAfterRenewal = previousDues + newCycleDue;
  const renewMaxPayable = isNaN(renewFeeNum) ? 0 : renewFeeNum;
  const renewPaymentRequired = renewDuesEnabled ? (isNaN(renewPaidNum) ? 0 : renewPaidNum) > 0 : (isNaN(renewFeeNum) ? 0 : renewFeeNum) > 0;

  return (
    <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-md w-full shadow-2xl max-h-[92vh] overflow-y-auto">
        <h3 className="font-display text-2xl uppercase mb-6 text-forest">Renew Membership</h3>

        {/* Read-only Member Information at top */}
        <div className="border border-hairline p-4 bg-paper/50 mb-4 space-y-2 font-mono text-xs">
          <div className="flex justify-between">
            <span className="text-grid uppercase text-[10px]">Member</span>
            <span className="font-semibold text-forest">{member.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-grid uppercase text-[10px]">Current Plan</span>
            <span className="text-forest">{member.plan}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-grid uppercase text-[10px]">Current Expiry</span>
            <span className="text-forest">{formatDateDisplay(member.expiry_date)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-grid uppercase text-[10px]">Renewal Date</span>
            <span className="text-forest">{formatDateDisplay(getLocalTodayString())}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-grid uppercase text-[10px]">
              {renewalEligibility?.requiresManualReview
                ? 'Unverified Legacy Due'
                : renewalEligibility?.hasCycles
                ? 'Previous Cycle Due'
                : 'Existing Due'}
            </span>
            <span className={member.pending_dues > 0 ? 'text-coral font-semibold' : 'text-forest font-semibold'}>
              ₹{member.pending_dues.toLocaleString('en-IN')}
            </span>
          </div>
          <div className="flex justify-between border-t border-hairline/60 pt-1.5">
            <span className="text-grid uppercase text-[10px]">Member Type</span>
            <span className={`text-[11px] font-semibold ${
              isEligibilityChecking
                ? 'text-grid'
                : renewalEligibility?.requiresManualReview
                ? 'text-coral'
                : 'text-forest'
            }`}>
              {isEligibilityChecking
                ? 'Checking...'
                : renewalEligibility?.requiresManualReview
                ? 'Legacy Member · Manual Review Required'
                : renewalEligibility?.hasCycles
                ? `Cycle-Aware (Cycle #${renewalEligibility.cycleCount})`
                : 'Legacy Member (Zero cycles)'}
            </span>
          </div>
        </div>

        {/* Eligibility & Policy Notifications */}
        {isEligibilityChecking && (
          <div className="border border-hairline p-2.5 text-center text-xs font-mono text-grid bg-paper/30 mb-4 animate-pulse">
            Checking renewal eligibility...
          </div>
        )}

        {!isEligibilityChecking && (eligibilityError || !renewalEligibility) && (
          <div className="border border-red-500/30 bg-red-500/5 p-4 space-y-1.5 mb-4 text-xs font-mono">
            <div className="text-red-600 font-bold uppercase flex items-center gap-1.5">
              <span>⚠</span>
              <span>Eligibility Verification Failed</span>
            </div>
            <p className="text-red-700 font-body">
              {eligibilityError || 'Unable to verify membership cycle history. Renewal submission is disabled.'}
            </p>
            <p className="text-grid text-[11px]">
              Renewal cannot proceed without cycle verification. Please refresh the page and try again.
            </p>
          </div>
        )}

        {!isEligibilityChecking && renewalEligibility?.requiresManualReview && (
          <div className="border border-coral/40 bg-coral/5 p-4 space-y-2 mb-4">
            <div className="flex items-center gap-2 text-coral font-mono text-xs uppercase font-bold">
              <span>⚠</span>
              <span>Manual Review Required</span>
            </div>
            <p className="text-xs font-body text-forest">
              Member has pre-existing unverified outstanding dues of{' '}
              <strong className="text-coral font-semibold">₹{member.pending_dues.toLocaleString('en-IN')}</strong>{' '}
              from before the MembershipCycle system.
            </p>
            <p className="text-xs font-body text-grid">
              Existing dues must be reconciled before renewal. Unverified old dues cannot be combined with the new renewal fee. Please reconcile and settle previous dues in Payments first.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/payments');
                }}
                className="font-mono text-xs text-forest underline hover:text-forest/70 font-semibold cursor-pointer"
              >
                Go to Payments to Reconcile →
              </button>
            </div>
          </div>
        )}

        {!isEligibilityChecking && renewalEligibility?.hasCycles && previousDues > 0 && (
          <div className="border border-forest/30 bg-forest/5 p-3 space-y-1 mb-4 text-xs font-mono">
            <div className="flex items-center gap-1.5 text-forest text-[11px] uppercase font-bold">
              <span>ℹ</span>
              <span>Cycle-Aware Member · Previous Cycle Dues</span>
            </div>
            <p className="text-[11px] text-grid font-body">
              Member has previous cycle outstanding dues of{' '}
              <strong className="text-coral font-semibold">₹{previousDues.toLocaleString('en-IN')}</strong>. Renewal payments apply directly to the new cycle. Previous cycle dues remain separate and must be settled in Payments.
            </p>
          </div>
        )}

        <form onSubmit={handleRenew} className="space-y-4 font-body">
          {/* Plan */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">Plan</label>
            <select
              value={renewPlan}
              onChange={(e) => handleRenewPlanChange(e.target.value)}
              className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none"
            >
              <option value="Monthly">Monthly</option>
              <option value="Quarterly">Quarterly</option>
              <option value="Half-Yearly">Half-Yearly</option>
              <option value="Annual">Annual</option>
            </select>
          </div>

          {/* Expiry Preview */}
          <div className="border border-dashed border-hairline p-3 text-xs font-mono text-grid flex justify-between items-center bg-paper/30">
            <span>
              Extension: <strong className="text-forest">
                {renewPlan === 'Monthly' ? '+1 month' : renewPlan === 'Quarterly' ? '+3 months' : renewPlan === 'Half-Yearly' ? '+6 months' : '+1 year'}
              </strong>
            </span>
            <span>
              Expected Expiry:{' '}
              <strong className="text-forest">
                {formatDateDisplay(calculatePreviewExpiryDate(member.expiry_date, renewPlan))}
              </strong>
            </span>
          </div>

          {/* Membership Fee */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">
              Membership Fee (₹) <span className="text-coral">*</span>
            </label>
            <input
              required
              type="number"
              min="0"
              step="1"
              placeholder="e.g. 1500"
              value={renewFeeInput}
              onChange={(e) => setRenewFeeInput(e.target.value)}
              className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
            />
            {renewFeeInput !== '' && Number(renewFeeInput) === 0 && (
              <p className="text-grid text-[11px] font-mono mt-1">
                Default price not configured
              </p>
            )}
          </div>

          {/* Dues [ OFF / ON ] */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">Dues</label>
            <div className="grid grid-cols-2 border border-hairline p-0.5 bg-paper">
              <button
                type="button"
                disabled={Boolean(renewalEligibility?.requiresManualReview) || Boolean(eligibilityError) || !renewalEligibility}
                onClick={() => {
                  setRenewDuesEnabled(false);
                }}
                className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  !renewDuesEnabled
                    ? 'bg-forest text-paper font-semibold shadow-sm'
                    : 'text-grid hover:text-forest'
                }`}
              >
                OFF
              </button>
              <button
                type="button"
                disabled={Boolean(renewalEligibility?.requiresManualReview) || Boolean(eligibilityError) || !renewalEligibility}
                onClick={() => {
                  setRenewDuesEnabled(true);
                  if (renewPaidInput === '') setRenewPaidInput('0');
                }}
                className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  renewDuesEnabled
                    ? 'bg-forest text-paper font-semibold shadow-sm'
                    : 'text-grid hover:text-forest'
                }`}
              >
                ON
              </button>
            </div>
          </div>

          {/* If Dues ON: Amount Paid Now */}
          {renewDuesEnabled && !renewalEligibility?.requiresManualReview && (
            <div>
              <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                Amount Paid Now (₹) <span className="text-coral">*</span>
              </label>
              <input
                required
                type="number"
                min="0"
                max={renewMaxPayable}
                step="1"
                placeholder="0"
                value={renewPaidInput}
                onChange={(e) => setRenewPaidInput(e.target.value)}
                className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
              />
            </div>
          )}

          {/* Live breakdown of fees and dues */}
          {renewalEligibility?.requiresManualReview ? (
            <div className="border border-coral/30 bg-coral/5 p-3 space-y-2 text-xs font-mono">
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">Unverified Legacy Due</span>
                <span className="text-coral font-semibold">₹{previousDues.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">New Cycle Fee</span>
                <span className="text-forest font-semibold">₹{(isNaN(renewFeeNum) ? 0 : renewFeeNum).toLocaleString('en-IN')}</span>
              </div>
              <div className="text-[11px] text-coral/90 pt-1 border-t border-coral/20 font-body">
                Do not combine unverified old dues with the new renewal fee. Reconcile and settle previous dues before renewing.
              </div>
            </div>
          ) : (
            <div className="border border-hairline p-3 bg-paper/50 space-y-1.5 text-xs font-mono">
              {previousDues > 0 && (
                <div className="flex justify-between">
                  <span className="text-grid uppercase text-[10px]">Previous Cycle Dues</span>
                  <span className="text-coral font-semibold">₹{previousDues.toLocaleString('en-IN')}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">Renewal Fee</span>
                <span>₹{(isNaN(renewFeeNum) ? 0 : renewFeeNum).toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between border-t border-hairline pt-1">
                <span className="text-grid uppercase text-[10px]">Paid Toward New Cycle</span>
                <span className="text-forest font-semibold">
                  ₹{(isNaN(renewPaidNum) ? 0 : renewPaidNum).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">New Cycle Due</span>
                <span className={newCycleDue > 0 ? 'text-coral font-semibold' : 'text-forest font-semibold'}>
                  ₹{newCycleDue.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between font-semibold border-t border-hairline pt-1 text-forest">
                <span className="text-grid uppercase text-[10px]">Total Outstanding</span>
                <span>₹{totalOutstandingAfterRenewal.toLocaleString('en-IN')}</span>
              </div>
            </div>
          )}

          {/* Payment Mode */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">
              Payment Mode {!renewPaymentRequired || renewalEligibility?.requiresManualReview ? '(Not Required)' : ''}
            </label>
            <select
              value={renewPaymentMode}
              onChange={(e) => setRenewPaymentMode(e.target.value)}
              disabled={!renewPaymentRequired || Boolean(renewalEligibility?.requiresManualReview)}
              className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Card">Card</option>
            </select>
          </div>

          {/* Due Date (Optional) - ONLY when total dues > 0 and eligible */}
          {!renewalEligibility?.requiresManualReview && totalOutstandingAfterRenewal > 0 && (
            <div>
              <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                Due Date <span className="text-grid">(Optional)</span>
              </label>
              <div className="relative">
                <input
                  type="date"
                  value={renewDueDate}
                  onChange={(e) => setRenewDueDate(e.target.value)}
                  className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
                />
                {renewDueDate && (
                  <button
                    type="button"
                    onClick={() => setRenewDueDate('')}
                    className="absolute right-8 top-1/2 -translate-y-1/2 text-xs font-mono text-grid hover:text-coral underline"
                    title="Clear Due Date"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Inline Error Message */}
          {renewError && (
            <div className="border border-red-500/20 bg-red-500/5 p-3 text-red-600 font-mono text-xs">
              {renewError}
            </div>
          )}

          <div className="flex gap-4 pt-4">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={onClose}
              disabled={isRenewSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="flex-1"
              disabled={
                isRenewSubmitting ||
                isEligibilityChecking ||
                Boolean(eligibilityError) ||
                !renewalEligibility ||
                !renewalEligibility.eligible ||
                renewalEligibility.requiresManualReview
              }
            >
              {isRenewSubmitting
                ? 'Renewing...'
                : isEligibilityChecking
                ? 'Checking Eligibility...'
                : eligibilityError || !renewalEligibility
                ? 'Verification Failed'
                : renewalEligibility.requiresManualReview
                ? 'Manual Review Required'
                : 'Renew Membership'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
