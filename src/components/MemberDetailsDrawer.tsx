import React, { useEffect, useState } from 'react';
import { Member, MemberPaymentSummary, Payment } from '../types';
import { StatusPill } from './StatusPill';
import { formatDisplayDate, formatCompactDate } from '../utils/dateUtils';
import { ArrowLeft, X } from 'lucide-react';
import { useAppStore } from '../store';

interface MemberDetailsDrawerProps {
  member: Member | null;
  onClose: () => void;
  onRenew?: (member: Member) => void;
  onManageConsent?: (member: Member) => void;
}

export const MemberDetailsDrawer: React.FC<MemberDetailsDrawerProps> = ({
  member,
  onClose,
}) => {
  const { members } = useAppStore();
  const [imageError, setImageError] = useState(false);
  const [paymentSummary, setPaymentSummary] = useState<MemberPaymentSummary | null>(
    member?.paymentSummary || null
  );

  // Authoritative photo resolution with store fallback if partial object omitted it
  const storeMember = members.find(m => m.id === member?.id);
  const candidatePhotoUrl = member?.photo_url || storeMember?.photo_url || null;
  const resolvedPhotoUrl = !imageError ? candidatePhotoUrl : null;

  // Reset image error on member change
  useEffect(() => {
    setImageError(false);
  }, [candidatePhotoUrl]);

  const getInitials = (name?: string): string => {
    if (!name || !name.trim()) return '?';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      return parts[0].charAt(0).toUpperCase();
    }
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  };

  // Prevent background scrolling while drawer is open
  useEffect(() => {
    if (!member) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [member, onClose]);

  // Load authoritative payment summary for the active cycle and latest payment
  useEffect(() => {
    if (!member) {
      setPaymentSummary(null);
      return;
    }

    let isMounted = true;
    if (member.paymentSummary) {
      setPaymentSummary(member.paymentSummary);
    }

    const loadPaymentSummary = async () => {
      try {
        const res = await fetch(`/api/members/${member.id}/payment-summary`, { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setPaymentSummary({
              membershipFee: data.membershipFee,
              totalPaid: data.totalPaid,
              pendingAmount: data.pendingAmount,
              lastPayment: data.lastPaymentAmount ?? data.lastPayment,
              lastPaymentDate: data.lastPaymentDate,
              paymentMode: data.paymentMode,
              hasCycle: data.hasCycle,
              cycleNumber: data.cycleNumber,
              cycle: data.cycle,
            });
          }
          return;
        }

        // Fallback: If dedicated endpoint is unavailable, query /api/payments
        const payRes = await fetch('/api/payments', { credentials: 'include' });
        if (payRes.ok && isMounted) {
          const payments: Payment[] = await payRes.json();
          const memberPayments = payments.filter(
            p => (p.memberId || p.member_id) === member.id
          );
          memberPayments.sort((a, b) => {
            const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            if (timeB !== timeA) return timeB - timeA;
            return (b.id || '').localeCompare(a.id || '');
          });

          const paymentWithCycle = memberPayments.find(p => p.cycle != null);
          const cycle = paymentWithCycle?.cycle;
          const latestPayment = memberPayments[0];

          setPaymentSummary({
            membershipFee: cycle ? cycle.planPrice : null,
            totalPaid: cycle ? cycle.amountPaid : null,
            pendingAmount: cycle ? cycle.balanceDue : null,
            lastPayment: latestPayment ? latestPayment.amount : null,
            lastPaymentDate: latestPayment ? latestPayment.date : null,
            paymentMode: latestPayment ? latestPayment.mode : null,
            hasCycle: !!cycle,
            cycle: cycle ? {
              id: cycle.id,
              cycleNumber: cycle.cycleNumber,
              planName: cycle.planName,
              startDate: cycle.startDate,
              expiryDate: cycle.expiryDate,
              dueDate: cycle.dueDate,
              planPrice: cycle.planPrice,
              amountPaid: cycle.amountPaid,
              balanceDue: cycle.balanceDue,
              status: cycle.status,
            } : null,
          });
        }
      } catch (err) {
        console.error('Failed to load payment summary:', err);
      }
    };

    loadPaymentSummary();

    return () => {
      isMounted = false;
    };
  }, [member?.id]);

  if (!member) return null;

  // Safe date formatter: returns '—' if genuinely unavailable, else DD/MM/YY
  const renderDateValue = (dateStr?: string | null) => {
    if (!dateStr || dateStr.trim() === '' || dateStr === '—') return '—';
    const formatted = formatCompactDate(dateStr);
    return formatted || '—';
  };

  const isConsentVerified = member.whatsappConsentStatus === 'CONSENTED';
  const isConsentOptedOut = member.whatsappConsentStatus === 'OPTED_OUT';

  // Audit whether a valid authoritative current MembershipCycle snapshot exists
  const hasCycle = Boolean(paymentSummary?.hasCycle && paymentSummary?.cycle);
  const currentCycle = paymentSummary?.cycle;

  // Canonical lifecycle status (guaranteed non-empty uppercase)
  const rawStatus = (member.status || '').trim();
  const canonicalStatus = rawStatus ? rawStatus.toUpperCase() : 'ACTIVE';

  // Profile Details derived fields (prefer current cycle snapshot if valid cycle exists)
  const displayPlan = hasCycle && currentCycle?.planName ? currentCycle.planName : (member.plan || '—');
  const displayStartDate = hasCycle && currentCycle?.startDate
    ? renderDateValue(currentCycle.startDate)
    : renderDateValue(member.start_date);
  const displayExpiryDate = hasCycle && currentCycle?.expiryDate
    ? renderDateValue(currentCycle.expiryDate)
    : renderDateValue(member.expiry_date);
  const displayPendingDue = hasCycle && currentCycle?.balanceDue != null
    ? currentCycle.balanceDue
    : (member.pending_dues ?? 0);
  const displayDueDate = hasCycle && currentCycle?.dueDate
    ? renderDateValue(currentCycle.dueDate)
    : renderDateValue(member.due_date);

  return (
    <div 
      className="fixed inset-0 bg-forest/40 backdrop-blur-sm z-50 flex justify-end animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label={`${member.name} Member Profile`}
    >
      {/* Backdrop click to dismiss */}
      <div 
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer container */}
      <div className="relative bg-paper border-l border-hairline w-full sm:max-w-md lg:max-w-lg h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 max-w-full z-10">
        {/* Top Header Bar: ← BACK    MEMBER PROFILE    × */}
        <div className="p-3.5 sm:p-4 border-b border-hairline flex items-center justify-between gap-3 bg-paper shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-xs uppercase tracking-wider text-forest border border-hairline hover:bg-forest/5 font-semibold cursor-pointer active:scale-95"
            aria-label="Back to previous screen"
          >
            <ArrowLeft size={14} />
            <span>BACK</span>
          </button>

          <h2 className="font-mono text-xs sm:text-sm font-bold uppercase tracking-widest text-forest">
            MEMBER PROFILE
          </h2>

          <button 
            type="button"
            className="text-grid hover:text-forest p-1.5 cursor-pointer -mr-1" 
            onClick={onClose}
            aria-label="Close member profile"
          >
            <X size={20} />
          </button>
        </div>

        {/* Member Identity Hero: [PHOTO] Member Name / Phone / [ STATUS ] */}
        <div className="p-4 sm:p-5 border-b border-hairline bg-paper/60 flex items-center gap-3.5 sm:gap-4 shrink-0">
          {resolvedPhotoUrl ? (
            <img 
              src={resolvedPhotoUrl} 
              alt={member.name} 
              onError={() => setImageError(true)}
              className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 object-cover mix-blend-luminosity opacity-90 border border-hairline" 
            />
          ) : (
            <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 bg-forest/10 border border-hairline flex items-center justify-center font-mono text-base sm:text-lg font-bold text-forest">
              {getInitials(member.name)}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-xl sm:text-2xl uppercase text-forest truncate tracking-tight font-bold">
              {member.name}
            </h3>
            <p className="font-mono text-xs text-grid mt-0.5 truncate">{member.phone}</p>
            <div className="mt-2 flex items-center">
              <StatusPill status={canonicalStatus} />
            </div>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 sm:space-y-5">
          {/* 1. PROFILE DETAILS */}
          <section className="border border-hairline bg-paper p-3.5 sm:p-4">
            <h4 className="font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-grid font-bold mb-2.5 pb-2 border-b border-hairline/60">
              PROFILE DETAILS
            </h4>
            <div className="divide-y divide-hairline/60 font-mono text-xs">
              <div className="flex items-center justify-between py-2">
                <span className="text-grid uppercase text-[11px]">Plan</span>
                <span className="text-forest font-semibold uppercase">{displayPlan}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-grid uppercase text-[11px]">Start Date</span>
                <span className="text-forest font-semibold">{displayStartDate}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-grid uppercase text-[11px]">Expiry Date</span>
                <span className="text-forest font-semibold">{displayExpiryDate}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-grid uppercase text-[11px]">Pending Due</span>
                <span className={`font-semibold ${displayPendingDue > 0 ? 'text-coral font-bold' : 'text-forest'}`}>
                  ₹{displayPendingDue.toLocaleString('en-IN')}
                </span>
              </div>
              {displayPendingDue > 0 && displayDueDate !== '—' && (
                <div className="flex items-center justify-between py-2">
                  <span className="text-grid uppercase text-[11px]">Due Date</span>
                  <span className="text-forest font-semibold">{displayDueDate}</span>
                </div>
              )}
            </div>
          </section>

          {/* 2. PAYMENT SUMMARY */}
          <section className="border border-hairline bg-paper p-3.5 sm:p-4">
            <h4 className="font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-grid font-bold mb-2.5 pb-2 border-b border-hairline/60">
              PAYMENT SUMMARY
            </h4>
            <div className="divide-y divide-hairline/60 font-mono text-xs">
              {hasCycle ? (
                <>
                  {/* Mode A: Member WITH valid current cycle */}
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Membership Fee</span>
                    <span className="text-forest font-semibold">
                      {paymentSummary?.membershipFee != null
                        ? `₹${paymentSummary.membershipFee.toLocaleString('en-IN')}`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Total Paid</span>
                    <span className="text-forest font-semibold">
                      {paymentSummary?.totalPaid != null
                        ? `₹${paymentSummary.totalPaid.toLocaleString('en-IN')}`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Pending Amount</span>
                    <span className={`font-semibold ${(paymentSummary?.pendingAmount ?? 0) > 0 ? 'text-coral font-bold' : 'text-forest'}`}>
                      {paymentSummary?.pendingAmount != null
                        ? `₹${paymentSummary.pendingAmount.toLocaleString('en-IN')}`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Last Payment</span>
                    <span className="text-forest font-semibold">
                      {paymentSummary?.lastPayment != null
                        ? `₹${paymentSummary.lastPayment.toLocaleString('en-IN')}`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Last Payment Date</span>
                    <span className="text-forest font-semibold">
                      {renderDateValue(paymentSummary?.lastPaymentDate)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Payment Mode</span>
                    <span className="text-forest font-semibold uppercase">
                      {paymentSummary?.paymentMode ? paymentSummary.paymentMode.toUpperCase() : '—'}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  {/* Mode B: Member WITHOUT valid cycle (Legacy / No-cycle) */}
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Current Cycle</span>
                    <span className="text-grid font-semibold uppercase text-[11px] tracking-wider">
                      DATA UNAVAILABLE
                    </span>
                  </div>

                  {paymentSummary?.lastPayment != null && (
                    <>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-grid uppercase text-[11px]">Latest Payment</span>
                        <span className="text-forest font-semibold">
                          ₹{paymentSummary.lastPayment.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-grid uppercase text-[11px]">Payment Date</span>
                        <span className="text-forest font-semibold">
                          {renderDateValue(paymentSummary?.lastPaymentDate)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-grid uppercase text-[11px]">Payment Mode</span>
                        <span className="text-forest font-semibold uppercase">
                          {paymentSummary.paymentMode ? paymentSummary.paymentMode.toUpperCase() : '—'}
                        </span>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </section>

          {/* 3. CONTACT */}
          <section className="border border-hairline bg-paper p-3.5 sm:p-4">
            <h4 className="font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-grid font-bold mb-2.5 pb-2 border-b border-hairline/60">
              CONTACT
            </h4>
            <div className="font-mono text-xs">
              <div className="flex items-center justify-between py-1">
                <span className="text-grid uppercase text-[11px]">Phone</span>
                <span className="text-forest font-semibold">{member.phone}</span>
              </div>
            </div>
          </section>

          {/* 4. WHATSAPP CONSENT */}
          <section className="border border-hairline bg-paper p-3.5 sm:p-4">
            <h4 className="font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-grid font-bold mb-2.5 pb-2 border-b border-hairline/60">
              WHATSAPP CONSENT
            </h4>
            <div className="divide-y divide-hairline/60 font-mono text-xs">
              <div className="flex items-center justify-between py-2">
                <span className="text-grid uppercase text-[11px]">Status</span>
                <span className={`px-2 py-0.5 border text-[10px] font-semibold uppercase ${
                  isConsentVerified
                    ? 'border-forest/40 bg-forest/5 text-forest'
                    : isConsentOptedOut
                    ? 'border-red-300 text-red-600 bg-red-50'
                    : 'border-amber-400 text-amber-700 bg-amber-50'
                }`}>
                  {isConsentVerified ? 'VERIFIED' : isConsentOptedOut ? 'OPTED OUT' : 'NOT VERIFIED'}
                </span>
              </div>

              {/* Show Source & Recorded At ONLY when verified */}
              {isConsentVerified && (
                <>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Source</span>
                    <span className="text-forest font-semibold uppercase">
                      {member.whatsappConsentSource || '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-grid uppercase text-[11px]">Recorded At</span>
                    <span className="text-forest font-semibold">
                      {renderDateValue(member.whatsappConsentAt)}
                    </span>
                  </div>
                </>
              )}

              {/* Show Withdrawn At only if it actually exists */}
              {member.whatsappConsentWithdrawnAt && (
                <div className="flex items-center justify-between py-2">
                  <span className="text-grid uppercase text-[11px]">Withdrawn At</span>
                  <span className="text-coral font-semibold">
                    {renderDateValue(member.whatsappConsentWithdrawnAt)}
                  </span>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
