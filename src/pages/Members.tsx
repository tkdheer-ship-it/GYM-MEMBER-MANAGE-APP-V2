import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppStore } from '../store';
import { PageHeader } from '../components/PageHeader';
import { Table, Column } from '../components/Table';
import { StatusPill } from '../components/StatusPill';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { PaymentReceiptModal } from '../components/PaymentReceiptModal';
import { MemberPhotoField } from '../components/MemberPhotoField';
import { Pagination } from '../components/Pagination';
import { Member, MembershipPlan, Payment } from '../types';
import { getLocalTodayString, formatHumanDate, formatCompactDate, formatDisplayDate, getDueStatus } from '../utils/dateUtils';

const fetchWithTimeout = async (url: string, options: RequestInit = {}, timeoutMs = 20000): Promise<Response> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return res;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Please check your connection and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
};

export const Members: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { refreshMembers: refreshStoreMembers, openMemberDetail } = useAppStore();
  const [dbMembers, setDbMembers] = useState<Member[]>([]);
  const [archivedMembers, setArchivedMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [archivedError, setArchivedError] = useState<string | null>(null);

  // Membership plans pricing state
  const [membershipPlans, setMembershipPlans] = useState<MembershipPlan[]>([]);
  const [plansLoadError, setPlansLoadError] = useState<boolean>(false);

  // Auto-open renewal or edit if requested via query param
  useEffect(() => {
    const renewMemberId = searchParams.get('renewMemberId');
    const editMemberId = searchParams.get('editMemberId');
    if (dbMembers.length > 0) {
      if (renewMemberId) {
        const target = dbMembers.find(m => m.id === renewMemberId);
        if (target) openRenewalModal(target);
      } else if (editMemberId) {
        const target = dbMembers.find(m => m.id === editMemberId);
        if (target) {
          setConsentActionError(null);
          setConsentActionSuccess(null);
          setEditAffirmativeConsent(false);
          setEditConsentSource('WALK_IN');
          setEditingMember(target);
        }
      }
    }
  }, [searchParams, dbMembers]);

  const fetchMembers = async () => {
    setLoading(true);
    try {
      const response = await fetchWithTimeout('/api/members', { credentials: 'include' });
      if (response.status === 401) throw new Error('Your session has expired. Please sign in again.');
      if (response.status === 403) throw new Error('You do not have access to members for this gym.');
      if (!response.ok) throw new Error('Members could not be loaded. Please try again.');
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('The member service is unavailable. Please try again.');
      }
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('The member service returned an unexpected response. Please try again.');
      setDbMembers(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error && (
        err.message === 'Your session has expired. Please sign in again.' ||
        err.message === 'You do not have access to members for this gym.' ||
        err.message === 'Members could not be loaded. Please try again.' ||
        err.message === 'The member service is unavailable. Please try again.' ||
        err.message === 'The member service returned an unexpected response. Please try again.' ||
        err.message.startsWith('Request timed out.')
      ) ? err.message : 'Members could not be loaded. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const fetchArchivedMembers = async () => {
    setArchivedError(null);
    try {
      const response = await fetchWithTimeout('/api/members/archived', { credentials: 'include' });
      if (!response.ok) throw new Error('Archived members could not be loaded. Please try again.');
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('Unexpected archived members response.');
      setArchivedMembers(data);
    } catch {
      setArchivedMembers([]);
      setArchivedError('Archived members could not be loaded. Please try again.');
    }
  };

  const fetchMembershipPlans = async () => {
    setPlansLoadError(false);
    try {
      const response = await fetch('/api/membership-plans', { credentials: 'include' });
      if (!response.ok) {
        throw new Error('Failed to fetch membership plans');
      }
      const data: MembershipPlan[] = await response.json();
      if (Array.isArray(data)) {
        setMembershipPlans(data);
      }
    } catch (err) {
      console.warn('Plan pricing unavailable:', err);
      setPlansLoadError(true);
    }
  };

  const CANONICAL_PLAN_MONTHS: Record<string, number> = {
    'Monthly': 1,
    'Quarterly': 3,
    'Half-Yearly': 6,
    'Annual': 12
  };

  const getPlanDurationMonths = (planName: string, plans: MembershipPlan[]): number => {
    const norm = planName.toLowerCase().trim();
    const found = plans.find(p => p.name.toLowerCase().trim() === norm);
    if (found && typeof found.durationMonths === 'number' && found.durationMonths > 0) {
      return found.durationMonths;
    }
    const canonicalKey = Object.keys(CANONICAL_PLAN_MONTHS).find(k => k.toLowerCase() === norm);
    if (canonicalKey) {
      return CANONICAL_PLAN_MONTHS[canonicalKey];
    }
    return 1;
  };

  const calculateAddMemberExpiryDate = (startDateStr: string, durationMonths: number): string => {
    if (!startDateStr) return '';
    const match = startDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return '';
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);

    const totalMonths = (month - 1) + durationMonths;
    const newYear = year + Math.floor(totalMonths / 12);
    const newMonth = (totalMonths % 12) + 1;

    const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
    const daysInMonth = [31, isLeapYear(newYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const maxDays = daysInMonth[newMonth - 1];
    const newDay = Math.min(day, maxDays);

    return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
  };

  const formatDateDDMMYYYY = (isoDateStr: string): string => {
    if (!isoDateStr) return '';
    const match = isoDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return isoDateStr;
    const [, y, m, d] = match;
    return `${d}-${m}-${y}`;
  };

  const getPlanPrice = (planName: string, plans: MembershipPlan[]): number | null => {
    const norm = planName.toLowerCase().trim();
    const found = plans.find(p => p.name.toLowerCase().trim() === norm);
    return found !== undefined ? found.price : null;
  };

  useEffect(() => {
    fetchMembers();
    fetchArchivedMembers();
    fetchMembershipPlans();
  }, []);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const getFilterFromParam = (param: string | null) => {
    if (!param) return 'All';
    const lower = param.toLowerCase().trim();
    if (lower === 'action-required' || lower === 'action_required' || lower === 'action required') {
      return 'Action Required';
    }
    if (lower === 'active') return 'Active';
    if (lower === 'expiring soon' || lower === 'expiring-soon') return 'Expiring Soon';
    if (lower === 'expired') return 'Expired';
    return param;
  };

  const [filterStatus, setFilterStatus] = useState<string>(() => getFilterFromParam(searchParams.get('filter')));

  // Keep filterStatus in sync if URL query parameter changes
  useEffect(() => {
    const param = searchParams.get('filter');
    const targetFilter = getFilterFromParam(param);
    setFilterStatus(targetFilter);
  }, [searchParams]);

  const handleFilterChange = (newStatus: string) => {
    setFilterStatus(newStatus);
    const newParams = new URLSearchParams(searchParams);
    if (newStatus === 'Action Required') {
      newParams.set('filter', 'action-required');
    } else if (newStatus === 'All') {
      newParams.delete('filter');
    } else {
      newParams.set('filter', newStatus);
    }
    setSearchParams(newParams, { replace: true });
  };

  // Add Member billing & dues state
  const [addPlan, setAddPlan] = useState<string>('Monthly');
  const [addStartDate, setAddStartDate] = useState<string>('');
  const [addExpiryDate, setAddExpiryDate] = useState<string>('');
  const [feeInput, setFeeInput] = useState<string>('');
  const [duesEnabled, setDuesEnabled] = useState<boolean>(false);
  const [paidInput, setPaidInput] = useState<string>('');
  const [addDueDate, setAddDueDate] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<string>('Cash');
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Add Member WhatsApp consent state (UNVERIFIED by default; never preselected)
  const [addRecordConsent, setAddRecordConsent] = useState<boolean>(false);
  const [addAffirmativeConsent, setAddAffirmativeConsent] = useState<boolean>(false);
  const [addConsentSource, setAddConsentSource] = useState<string>('WALK_IN');

  // Add Member profile photo state
  const [addMemberName, setAddMemberName] = useState<string>('');
  const [addPhotoPreview, setAddPhotoPreview] = useState<string | null>(null);
  const [addPhotoDataUri, setAddPhotoDataUri] = useState<string | null>(null);

  // Edit Member / Consent Action state
  const [consentActionLoading, setConsentActionLoading] = useState<boolean>(false);
  const [consentActionError, setConsentActionError] = useState<string | null>(null);
  const [consentActionSuccess, setConsentActionSuccess] = useState<string | null>(null);
  const [editAffirmativeConsent, setEditAffirmativeConsent] = useState<boolean>(false);
  const [editConsentSource, setEditConsentSource] = useState<string>('WALK_IN');

  // Auto-calculate expiry whenever start_date, plan, or membershipPlans change
  useEffect(() => {
    if (addStartDate) {
      const duration = getPlanDurationMonths(addPlan, membershipPlans);
      setAddExpiryDate(calculateAddMemberExpiryDate(addStartDate, duration));
    } else {
      setAddExpiryDate('');
    }
  }, [addPlan, addStartDate, membershipPlans]);

  const resetAddForm = () => {
    setAddPlan('Monthly');
    setAddStartDate('');
    setAddExpiryDate('');
    setFeeInput('');
    setDuesEnabled(false);
    setPaidInput('');
    setAddDueDate('');
    setPaymentMode('Cash');
    setAddRecordConsent(false);
    setAddAffirmativeConsent(false);
    setAddConsentSource('WALK_IN');
    setAddMemberName('');
    setAddPhotoPreview(null);
    setAddPhotoDataUri(null);
    setAddError(null);
    setIsSubmitting(false);
  };

  const openAddModal = () => {
    const defaultPlan = 'Monthly';
    setAddPlan(defaultPlan);
    setAddStartDate('');
    setAddExpiryDate('');
    setDuesEnabled(false);
    setPaidInput('');
    setAddDueDate('');
    setPaymentMode('Cash');
    setAddRecordConsent(false);
    setAddAffirmativeConsent(false);
    setAddConsentSource('WALK_IN');
    setAddMemberName('');
    setAddPhotoPreview(null);
    setAddPhotoDataUri(null);
    setAddError(null);
    setIsSubmitting(false);

    const price = getPlanPrice(defaultPlan, membershipPlans);
    if (price !== null) {
      setFeeInput(String(price));
    } else {
      setFeeInput('');
    }
    setShowAdd(true);
  };

  const handleAddPlanChange = (newPlan: string) => {
    setAddPlan(newPlan);
    const price = getPlanPrice(newPlan, membershipPlans);
    if (price !== null) {
      setFeeInput(String(price));
    }
    if (addStartDate) {
      const duration = getPlanDurationMonths(newPlan, membershipPlans);
      setAddExpiryDate(calculateAddMemberExpiryDate(addStartDate, duration));
    }
  };

  // Renewal modal state
  interface RenewalEligibility {
    memberId: string;
    hasCycles: boolean;
    cycleCount: number;
    isLegacy: boolean;
    pendingDues: number;
    eligible: boolean;
    requiresManualReview: boolean;
    reason: string | null;
  }

  const [renewingMember, setRenewingMember] = useState<Member | null>(null);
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
  const [renewSuccess, setRenewSuccess] = useState<string | null>(null);
  const [isRenewSubmitting, setIsRenewSubmitting] = useState<boolean>(false);

  // Prevent background scroll while renewal modal is open
  useEffect(() => {
    if (renewingMember) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [renewingMember]);

  // Auto-dismiss renewal success message after 5 seconds
  useEffect(() => {
    if (renewSuccess) {
      const timer = setTimeout(() => {
        setRenewSuccess(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [renewSuccess]);

  const getLocalTodayString = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const formatDateDisplay = (dateStr: string) => {
    if (!dateStr) return '-';
    const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const d = new Date(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10));
      return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    return dateStr;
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

  const openRenewalModal = async (member: Member) => {
    // 1. Preserve selected member data in renewal state first
    setRenewingMember(member);
    setRenewalEligibility(null);
    setIsEligibilityChecking(true);
    setEligibilityError(null);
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

    // Generate fresh UUIDv4 idempotency key for this intentional renewal session
    const freshIdempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
    setRenewIdempotencyKey(freshIdempotencyKey);

    // 2. Close Member Details Drawer so it does not remain open underneath
    setSelectedMember(null);

    // 3. Fetch read-only renewal eligibility from backend
    try {
      const response = await fetch(`/api/members/${member.id}/renewal-eligibility`, {
        credentials: 'include'
      });
      if (response.ok) {
        const eligibilityData: RenewalEligibility = await response.json();
        setRenewalEligibility(eligibilityData);
      } else {
        const errData = await response.json().catch(() => ({}));
        setEligibilityError(errData.error || 'Failed to verify renewal eligibility');
      }
    } catch (eligibilityErr) {
      console.error('Error fetching renewal eligibility:', eligibilityErr);
      setEligibilityError('Network error while checking renewal eligibility');
    } finally {
      setIsEligibilityChecking(false);
    }
  };

  const handleRenewPlanChange = (newPlan: string) => {
    setRenewPlan(newPlan);
    const price = getPlanPrice(newPlan, membershipPlans);
    if (price !== null) {
      setRenewFeeInput(String(price));
    }
  };

  const handleRenew = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!renewingMember || isRenewSubmitting) return;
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
        `Manual review required: Member has pre-existing unverified outstanding dues of ₹${renewingMember.pending_dues.toLocaleString('en-IN')} from before the MembershipCycle system. Outstanding dues must be reconciled before renewal.`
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
    if (newCycleBalanceDue > 0 || (renewingMember.pending_dues > 0 && renewDueDate.trim())) {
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

      const response = await fetch(`/api/members/${renewingMember.id}/renew`, {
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
          original_expiry_date: renewingMember.expiry_date,
          original_pending_dues: renewingMember.pending_dues,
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
          await fetchMembers();
          refreshStoreMembers?.();
          return;
        }
        throw new Error(errorMsg);
      }

      const result = await response.json();
      setRenewingMember(null);
      setSelectedMember(null);
      setRenewSuccess('Membership renewed successfully.');
      await fetchMembers();
      refreshStoreMembers?.();
    } catch (err) {
      setRenewError(err instanceof Error ? err.message : 'Failed to renew membership');
    } finally {
      setIsRenewSubmitting(false);
    }
  };

  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [memberToDelete, setMemberToDelete] = useState<string | null>(null);

  // Edit Member profile photo state
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);
  const [editPhotoDataUri, setEditPhotoDataUri] = useState<string | null>(null);
  const [editPhotoRemoved, setEditPhotoRemoved] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [isEditSubmitting, setIsEditSubmitting] = useState<boolean>(false);

  // Sync edit member photo state when editingMember changes
  useEffect(() => {
    if (editingMember) {
      setEditPhotoPreview(editingMember.photo_url || null);
      setEditPhotoDataUri(null);
      setEditPhotoRemoved(false);
      setEditError(null);
      setIsEditSubmitting(false);
    } else {
      setEditPhotoPreview(null);
      setEditPhotoDataUri(null);
      setEditPhotoRemoved(false);
      setEditError(null);
      setIsEditSubmitting(false);
    }
  }, [editingMember]);

  // Selected member payment history state
  const [memberPayments, setMemberPayments] = useState<Payment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState<boolean>(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [selectedReceiptPayment, setSelectedReceiptPayment] = useState<Payment | null>(null);

  // Load payment history on-demand when selectedMember changes
  useEffect(() => {
    if (!selectedMember) {
      setMemberPayments([]);
      setPaymentsLoading(false);
      setPaymentsError(null);
      return;
    }

    let isMounted = true;
    setPaymentsLoading(true);
    setPaymentsError(null);
    setMemberPayments([]); // Clear previous member records immediately to prevent stale flash

    const loadMemberPayments = async () => {
      try {
        const res = await fetch('/api/payments', { credentials: 'include' });
        if (!res.ok) {
          throw new Error('Failed to fetch payments');
        }
        const data: Payment[] = await res.json();
        if (!isMounted) return;

        // Filter payments for this specific member
        const memberOnly = data.filter(
          p => (p.memberId || p.member_id) === selectedMember.id
        );

        // Sort newest first: primary by createdAt desc, secondary by id desc
        memberOnly.sort((a, b) => {
          const timeA = (a as any).createdAt ? new Date((a as any).createdAt).getTime() : 0;
          const timeB = (b as any).createdAt ? new Date((b as any).createdAt).getTime() : 0;
          if (timeB !== timeA) return timeB - timeA;
          return (b.id || '').localeCompare(a.id || '');
        });

        // Limit to latest 5 payments in drawer
        setMemberPayments(memberOnly.slice(0, 5));
      } catch (err) {
        if (!isMounted) return;
        setPaymentsError('Unable to load payment history.');
      } finally {
        if (isMounted) {
          setPaymentsLoading(false);
        }
      }
    };

    loadMemberPayments();

    return () => {
      isMounted = false;
    };
  }, [selectedMember?.id]);

  // Sync selectedMember whenever dbMembers refreshes
  useEffect(() => {
    if (selectedMember) {
      const updated = dbMembers.find(m => m.id === selectedMember.id);
      if (updated && (
        updated.pending_dues !== selectedMember.pending_dues ||
        updated.due_date !== selectedMember.due_date ||
        updated.expiry_date !== selectedMember.expiry_date ||
        updated.status !== selectedMember.status ||
        updated.plan !== selectedMember.plan
      )) {
        setSelectedMember(updated);
      }
    }
  }, [dbMembers]);

  const sourceMembers = filterStatus === 'Archived' ? archivedMembers : dbMembers;
  const filteredMembers = sourceMembers.filter(m => {
    const matchesSearch = m.name.toLowerCase().includes(search.toLowerCase()) || m.phone.includes(search);
    const matchesStatus =
      filterStatus === 'All' || filterStatus === 'Archived'
        ? true
        : filterStatus === 'Action Required' || filterStatus === 'action-required'
        ? m.status === 'Expiring Soon' || m.status === 'Expired' || (m.pending_dues || 0) > 0
        : m.status === filterStatus;
    return matchesSearch && matchesStatus;
  });

  const MEMBERS_PER_PAGE = 25;
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Reset pagination when search query or filter status changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, filterStatus]);

  const totalPages = Math.max(1, Math.ceil(filteredMembers.length / MEMBERS_PER_PAGE));
  const paginatedMembers = useMemo(() => {
    const start = (currentPage - 1) * MEMBERS_PER_PAGE;
    return filteredMembers.slice(start, start + MEMBERS_PER_PAGE);
  }, [filteredMembers, currentPage]);

  const columns: Column<Member>[] = [
    {
      key: 'member',
      header: 'Member',
      headerClassName: 'w-[28%] xl:w-auto',
      className: 'w-[28%] xl:w-auto',
      render: (m) => (
        <MemberIdentity member={m} size="md" />
      )
    },
    {
      key: 'status',
      header: 'Status',
      headerClassName: 'w-[14%] xl:w-auto',
      className: 'w-[14%] xl:w-auto',
      render: (m) => <StatusPill status={m.status} />
    },
    {
      key: 'plan',
      header: 'Plan',
      headerClassName: 'w-[12%] xl:w-auto',
      className: 'w-[12%] xl:w-auto',
      render: (m) => (
        <span className="font-mono text-[11px] sm:text-xs leading-tight block break-words">
          {m.plan}
        </span>
      )
    },
    {
      key: 'expiry',
      header: 'Expiry Date',
      headerClassName: 'w-[13%] xl:w-auto',
      className: 'w-[13%] xl:w-auto',
      render: (m) => (
        <span className="font-mono text-[10px] sm:text-[11px] xl:text-xs whitespace-nowrap">
          {formatDisplayDate(m.expiry_date)}
        </span>
      )
    },
    {
      key: 'whatsappConsent',
      header: 'Consent',
      headerClassName: 'w-[16%] xl:w-auto',
      className: 'w-[16%] xl:w-auto',
      render: (m) => {
        const isConsented = m.whatsappConsentStatus === 'CONSENTED';
        const isOptedOut = m.whatsappConsentStatus === 'OPTED_OUT';
        const label = isConsented ? 'Consent Verified' : isOptedOut ? 'Opted Out' : 'Consent Not Verified';
        const shortLabel = isConsented ? 'Verified' : isOptedOut ? 'Opted Out' : 'Unverified';
        return (
          <span className={`font-mono text-[8.5px] sm:text-[9px] xl:text-[10px] uppercase px-1.5 sm:px-1.5 xl:px-2 py-0.5 border font-semibold inline-block whitespace-nowrap ${
            isConsented
              ? 'border-forest/40 bg-forest/5 text-forest'
              : isOptedOut
              ? 'border-red-300 text-red-600 bg-red-50'
              : 'border-amber-400 text-amber-700 bg-amber-50'
          }`}>
            <span className="xl:hidden">{shortLabel}</span>
            <span className="hidden xl:inline">{label}</span>
          </span>
        );
      }
    },
    {
      key: 'action',
      header: 'Action',
      headerClassName: 'w-[17%] xl:w-auto',
      className: 'w-[17%] xl:w-auto',
      render: (m) => (
        <div className="flex items-center gap-1.5 sm:gap-2 xl:gap-3 whitespace-nowrap">
          {filterStatus === 'Archived' ? (
            <button
              type="button"
              className="font-mono text-[9px] sm:text-[9.5px] xl:text-[10px] uppercase tracking-wider text-forest hover:text-forest/80 font-semibold underline cursor-pointer py-0.5"
              onClick={() => handleRestoreMember(m.id)}
            >
              Restore
            </button>
          ) : (
            <>
              <button
                type="button"
                className="font-mono text-[9px] sm:text-[9.5px] xl:text-[10px] uppercase tracking-wider text-forest hover:text-forest/80 font-semibold underline cursor-pointer py-0.5"
                onClick={() => openRenewalModal(m)}
              >
                Renew
              </button>
              <button
                type="button"
                className="font-mono text-[9px] sm:text-[9.5px] xl:text-[10px] uppercase tracking-wider text-grid hover:text-forest underline cursor-pointer py-0.5 font-medium"
                onClick={() => {
                  setConsentActionError(null);
                  setConsentActionSuccess(null);
                  setEditAffirmativeConsent(false);
                  setEditConsentSource('WALK_IN');
                  setEditingMember(m);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="font-mono text-[9px] sm:text-[9.5px] xl:text-[10px] uppercase tracking-wider text-red-600 hover:text-red-700 underline cursor-pointer py-0.5 font-medium"
                onClick={() => setMemberToDelete(m.id)}
              >
                Archive
              </button>
            </>
          )}
        </div>
      )
    }
  ];

  const handleUpdateConsent = async (
    memberId: string,
    status: 'CONSENTED' | 'OPTED_OUT' | 'UNVERIFIED',
    affirmativeConsent?: boolean,
    source?: string
  ) => {
    setConsentActionLoading(true);
    setConsentActionError(null);
    setConsentActionSuccess(null);
    try {
      const payload: Record<string, any> = { status };
      if (status === 'CONSENTED') {
        payload.affirmativeConsent = affirmativeConsent;
        payload.source = source || 'WALK_IN';
      }

      const res = await fetch(`/api/members/${memberId}/consent`, {
        credentials: 'include',
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to update member consent');
      }

      const resData = await res.json();
      const updated = resData.member;
      
      setDbMembers(prev => prev.map(m => m.id === memberId ? { ...m, ...updated } : m));
      if (editingMember && editingMember.id === memberId) {
        setEditingMember(prev => prev ? { ...prev, ...updated } : null);
      }
      if (selectedMember && selectedMember.id === memberId) {
        setSelectedMember(prev => prev ? { ...prev, ...updated } : null);
      }

      setConsentActionSuccess(
        status === 'CONSENTED'
          ? 'WhatsApp consent recorded successfully.'
          : status === 'OPTED_OUT'
          ? 'Member opt-out recorded. All automated WhatsApp reminders blocked.'
          : 'Member WhatsApp consent reset to Unverified.'
      );
      setEditAffirmativeConsent(false);
      await fetchMembers();
    } catch (err: any) {
      setConsentActionError(err.message || 'Error updating consent');
    } finally {
      setConsentActionLoading(false);
    }
  };

  const handleEdit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingMember) return;
    setEditError(null);
    setIsEditSubmitting(true);
    
    // Safely capture form element and its data synchronously before any async gap
    const form = e.currentTarget;
    if (!form || !(form instanceof HTMLFormElement)) {
      setEditError('Form context not available.');
      setIsEditSubmitting(false);
      return;
    }

    const formData = new FormData(form);
    const formName = (formData.get('name') as string)?.trim() || editingMember.name;
    const formPhone = (formData.get('phone') as string)?.trim() || editingMember.phone;
    const formPlan = (formData.get('plan') as string) || editingMember.plan;
    const formStartDate = (formData.get('start_date') as string) || editingMember.start_date;
    const formExpiryDate = (formData.get('expiry_date') as string) || editingMember.expiry_date;

    let finalPhotoUrl = editingMember.photo_url || '';
    let newlyUploadedPhotoUrl = '';

    try {
      // If new photo was selected, upload to persistent Cloudinary storage first
      if (editPhotoDataUri) {
        const uploadRes = await fetchWithTimeout('/api/upload/member-photo', {
          credentials: 'include',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: editPhotoDataUri })
        }, 20000);
        if (!uploadRes.ok) {
          const uploadErr = await uploadRes.json().catch(() => ({}));
          throw new Error(uploadErr.error || 'Failed to upload photo to persistent storage.');
        }
        const uploadData = await uploadRes.json();
        finalPhotoUrl = uploadData.url;
        newlyUploadedPhotoUrl = uploadData.url;
      } else if (editPhotoRemoved) {
        finalPhotoUrl = '';
      }

      const memberData = {
        name: formName,
        phone: formPhone,
        plan: formPlan,
        start_date: formStartDate,
        expiry_date: formExpiryDate,
        photo_url: finalPhotoUrl,
        status: editingMember.status,
        pending_dues: editingMember.pending_dues,
      };

      const response = await fetchWithTimeout(`/api/members/${editingMember.id}`, {
        credentials: 'include',
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(memberData)
      }, 20000);
      
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to update member');
      }
      
      const updatedMember = await response.json();
      setDbMembers(prev => prev.map(m => m.id === editingMember.id ? { ...m, ...updatedMember } : m));
      setEditingMember(null);
      // Run background refreshes without holding the modal state hostage
      fetchMembers().catch(() => {});
      refreshStoreMembers().catch(() => {});
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Error updating member');
      // Requirement 2: If new image was uploaded to Cloudinary but member update failed, clean it up so it does not become orphaned
      if (newlyUploadedPhotoUrl) {
        fetch('/api/upload/member-photo/cleanup', {
          credentials: 'include',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: newlyUploadedPhotoUrl })
        }).catch((cleanErr) => console.error('Failed to cleanup orphaned photo:', cleanErr));
      }
    } finally {
      setIsEditSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!memberToDelete) return;
    const id = memberToDelete;
    try {
      const response = await fetch(`/api/members/${id}`, {
        credentials: 'include',
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        let errorMsg = data.error || 'Failed to archive member';
        if (response.status === 404) errorMsg = data.error || 'Member not found';
        if (response.status === 401) errorMsg = 'Not authenticated';
        throw new Error(errorMsg);
      }
      setDbMembers(prev => prev.filter(m => m.id !== id));
      if (selectedMember?.id === id) setSelectedMember(null);
      if (editingMember?.id === id) setEditingMember(null);
      setMemberToDelete(null);
      await Promise.all([fetchMembers(), fetchArchivedMembers()]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error archiving member');
      setMemberToDelete(null);
    }
  };

  const handleRestoreMember = async (id: string) => {
    try {
      const response = await fetch(`/api/members/${id}/restore`, {
        credentials: 'include',
        method: 'POST',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to restore member');
      }
      await Promise.all([fetchMembers(), fetchArchivedMembers()]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error restoring member');
    }
  };

  const handleAdd = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAddError(null);
    setIsSubmitting(true);
    let uploadedPhotoUrl = '';

    const form = e.currentTarget;
    if (!form || !(form instanceof HTMLFormElement)) {
      setAddError('Form context not available.');
      setIsSubmitting(false);
      return;
    }
    const formData = new FormData(form);

    try {
      // Validate Membership Fee
      if (!feeInput.trim()) {
        throw new Error('Membership fee is required.');
      }
      const feeVal = Number(feeInput);
      if (isNaN(feeVal) || !Number.isInteger(feeVal) || feeVal < 0) {
        throw new Error('Membership fee must be a non-negative integer.');
      }

      // Validate Dues / Amount Paid
      let amountPaidVal = feeVal;
      if (duesEnabled) {
        if (!paidInput.trim()) {
          throw new Error('Amount paid now is required when dues is ON.');
        }
        amountPaidVal = Number(paidInput);
        if (isNaN(amountPaidVal) || !Number.isInteger(amountPaidVal) || amountPaidVal < 0) {
          throw new Error('Amount paid must be a non-negative integer.');
        }
        if (amountPaidVal > feeVal) {
          throw new Error('Amount paid cannot exceed the membership fee.');
        }
      }

      // Determine if payment record is required
      const requiresPayment = duesEnabled ? amountPaidVal > 0 : feeVal > 0;
      if (requiresPayment && (!paymentMode || !['Cash', 'UPI', 'Card'].includes(paymentMode))) {
        throw new Error('Please select a valid payment mode.');
      }

      // Local calendar date (YYYY-MM-DD) avoiding UTC offset shifts
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      const localPaymentDate = `${year}-${month}-${day}`;

      const addRemainingDue = duesEnabled
        ? Math.max(0, feeVal - amountPaidVal)
        : 0;

      const finalStartDate = addStartDate || (formData.get('start_date') as string) || '';
      const finalExpiryDate = addExpiryDate || (formData.get('expiry_date') as string) || '';

      if (!finalStartDate.trim() || !finalExpiryDate.trim()) {
        throw new Error('Start date and calculated expiry date are required.');
      }

      if (addRecordConsent && !addAffirmativeConsent) {
        throw new Error('Affirmative confirmation is required to record WhatsApp consent.');
      }

      // Persist photo to Cloudinary if user selected a photo
      if (addPhotoDataUri) {
        const uploadRes = await fetchWithTimeout('/api/upload/member-photo', {
          credentials: 'include',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ image: addPhotoDataUri })
        }, 20000);

        if (!uploadRes.ok) {
          const uploadErr = await uploadRes.json().catch(() => ({}));
          throw new Error(uploadErr.error || 'Failed to upload member profile photo to persistent storage.');
        }

        const uploadData = await uploadRes.json();
        uploadedPhotoUrl = uploadData.url;
      }

      const memberPayload: Record<string, any> = {
        name: addMemberName.trim() || (formData.get('name') as string),
        phone: formData.get('phone') as string,
        photo_url: uploadedPhotoUrl,
        plan: addPlan || (formData.get('plan') as string),
        start_date: finalStartDate,
        expiry_date: finalExpiryDate,
        status: 'Active',
        membership_fee: feeVal,
        dues_enabled: duesEnabled,
        amount_paid: amountPaidVal
      };

      if (addRemainingDue > 0) {
        memberPayload.due_date = addDueDate.trim() ? addDueDate.trim() : null;
      } else {
        memberPayload.due_date = null;
      }

      if (requiresPayment) {
        memberPayload.payment_mode = paymentMode;
        memberPayload.payment_date = localPaymentDate;
      }

      if (addRecordConsent) {
        memberPayload.recordConsent = true;
        memberPayload.affirmativeConsent = true;
        memberPayload.whatsappConsentSource = addConsentSource;
      }

      const response = await fetchWithTimeout('/api/members', {
        credentials: 'include',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(memberPayload)
      }, 20000);
      
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to create member');
      }
      
      const newMember = await response.json();
      setDbMembers(prev => [newMember, ...prev]);
      resetAddForm();
      setShowAdd(false);
    } catch (err: any) {
      setAddError(err instanceof Error ? err.message : 'Error creating member');
      // Requirement 4: If image was uploaded to Cloudinary but member creation failed, clean up immediately
      if (uploadedPhotoUrl) {
        fetch('/api/upload/member-photo/cleanup', {
          credentials: 'include',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: uploadedPhotoUrl })
        }).catch((cleanErr) => console.error('Failed to cleanup orphaned photo:', cleanErr));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const feeNum = feeInput === '' ? 0 : Number(feeInput);
  const paidNum = paidInput === '' ? 0 : Number(paidInput);
  const displayRemainingDue = duesEnabled
    ? Math.max(0, (isNaN(feeNum) ? 0 : feeNum) - (isNaN(paidNum) ? 0 : paidNum))
    : 0;

  // Clear Add Member due_date if remaining due becomes 0 or dues toggled off
  useEffect(() => {
    if (!duesEnabled || displayRemainingDue === 0) {
      if (addDueDate !== '') {
        setAddDueDate('');
      }
    }
  }, [duesEnabled, displayRemainingDue]);

  if (error) {
    return (
      <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
        <PageHeader title="Members" description="Manage gym members and subscriptions." />
        <div role="alert" className="border border-red-500/20 bg-red-500/5 p-4 text-red-500 font-mono text-sm">
          <p className="font-body">{error}</p>
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            onClick={() => {
              setError(null);
              setLoading(true);
              void fetchMembers();
              void fetchArchivedMembers();
              void fetchMembershipPlans();
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const renewFeeNum = renewFeeInput === '' ? 0 : Number(renewFeeInput);
  const previousDues = renewingMember ? renewingMember.pending_dues : 0;
  const isLegacyWithDues = Boolean(renewalEligibility?.requiresManualReview);

  // Maximum payable during renewal is the new renewal fee
  const renewMaxPayable = isNaN(renewFeeNum) ? 0 : Math.max(0, renewFeeNum);

  // Paid now toward the renewal fee
  const renewPaidNum = renewDuesEnabled
    ? (renewPaidInput === '' ? 0 : Number(renewPaidInput))
    : renewMaxPayable;

  // New cycle balance due
  const newCycleDue = renewDuesEnabled
    ? Math.max(0, renewMaxPayable - (isNaN(renewPaidNum) ? 0 : renewPaidNum))
    : 0;

  // Total outstanding after renewal: previous cycle dues + new cycle due
  const totalOutstandingAfterRenewal = previousDues + newCycleDue;

  const renewPaymentRequired = renewPaidNum > 0;

  return (
    <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
      <PageHeader 
        title="Members" 
        description="Manage gym members and subscriptions." 
        action={<Button onClick={openAddModal}>Add Member</Button>}
      />

      {showAdd && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-md w-full shadow-2xl max-h-[92vh] overflow-y-auto">
            <h3 className="font-display text-2xl uppercase mb-6 text-forest">Add Member</h3>
            <form onSubmit={handleAdd} className="space-y-4 font-body">
              {/* PROFILE PHOTO at TOP of Add Member form */}
              <MemberPhotoField
                currentPhotoUrl={addPhotoPreview}
                memberName={addMemberName}
                onPhotoSelected={(result) => {
                  setAddPhotoPreview(result.dataUri);
                  setAddPhotoDataUri(result.dataUri);
                }}
                onPhotoRemoved={() => {
                  setAddPhotoPreview(null);
                  setAddPhotoDataUri(null);
                }}
                disabled={isSubmitting}
              />

              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Name</label>
                <input
                  required
                  name="name"
                  value={addMemberName}
                  onChange={(e) => setAddMemberName(e.target.value)}
                  className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Phone</label>
                <input required name="phone" type="tel" className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Plan</label>
                  <select 
                    name="plan" 
                    value={addPlan}
                    onChange={(e) => handleAddPlanChange(e.target.value)}
                    className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Quarterly">Quarterly</option>
                    <option value="Half-Yearly">Half-Yearly</option>
                    <option value="Annual">Annual</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Start Date</label>
                  <input 
                    required 
                    name="start_date" 
                    type="date" 
                    value={addStartDate}
                    onChange={(e) => setAddStartDate(e.target.value)}
                    className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" 
                  />
                </div>
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                  Expiry Date <span className="text-grid/60 font-mono text-[9px]">(Auto-calculated)</span>
                </label>
                <input 
                  type="text" 
                  readOnly 
                  tabIndex={-1}
                  value={addExpiryDate ? formatDateDDMMYYYY(addExpiryDate) : ''}
                  placeholder="Select Start Date" 
                  className="w-full border border-hairline bg-forest/5 px-3 py-2 text-sm text-forest font-mono focus:outline-none cursor-not-allowed select-none" 
                />
                <input type="hidden" name="expiry_date" value={addExpiryDate} />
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
                  value={feeInput} 
                  onChange={(e) => setFeeInput(e.target.value)} 
                  className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" 
                />
                {plansLoadError && (
                  <p className="text-amber-600 text-[11px] font-mono mt-1">
                    Plan pricing unavailable. Enter fee manually.
                  </p>
                )}
                {!plansLoadError && feeInput !== '' && Number(feeInput) === 0 && (
                  <p className="text-grid text-[11px] font-mono mt-1">
                    Default price not configured
                  </p>
                )}
              </div>

              {/* Dues Toggle */}
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Dues</label>
                <div className="grid grid-cols-2 border border-hairline p-0.5 bg-paper">
                  <button
                    type="button"
                    onClick={() => setDuesEnabled(false)}
                    className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                      !duesEnabled 
                        ? 'bg-forest text-paper font-semibold shadow-sm' 
                        : 'text-grid hover:text-forest'
                    }`}
                  >
                    OFF (Full Pay)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDuesEnabled(true);
                      if (paidInput === '') setPaidInput('0');
                    }}
                    className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                      duesEnabled 
                        ? 'bg-forest text-paper font-semibold shadow-sm' 
                        : 'text-grid hover:text-forest'
                    }`}
                  >
                    ON (Partial / Due)
                  </button>
                </div>
              </div>

              {/* When Dues = OFF */}
              {!duesEnabled && (
                <div className="border border-hairline p-3 bg-paper/50 flex justify-between items-center text-xs font-mono">
                  <div>
                    <span className="text-grid uppercase text-[10px] block">Paid Now</span>
                    <span className="text-forest font-semibold">
                      ₹{isNaN(feeNum) ? 0 : feeNum.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-grid uppercase text-[10px] block">Remaining Due</span>
                    <span className="text-forest font-semibold">₹0</span>
                  </div>
                </div>
              )}

              {/* When Dues = ON */}
              {duesEnabled && (
                <div className="space-y-3">
                  <div>
                    <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                      Amount Paid Now (₹) <span className="text-coral">*</span>
                    </label>
                    <input
                      required
                      type="number"
                      min="0"
                      max={feeNum > 0 ? feeNum : undefined}
                      step="1"
                      placeholder="0"
                      value={paidInput}
                      onChange={(e) => setPaidInput(e.target.value)}
                      className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
                    />
                  </div>
                  <div className="border border-hairline p-3 bg-paper/50 flex justify-between items-center text-xs font-mono">
                    <div>
                      <span className="text-grid uppercase text-[10px] block">Paid Now</span>
                      <span className="text-forest font-semibold">
                        ₹{isNaN(paidNum) ? 0 : paidNum.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-grid uppercase text-[10px] block">Remaining Due</span>
                      <span className={displayRemainingDue > 0 ? 'text-coral font-semibold' : 'text-forest font-semibold'}>
                        ₹{displayRemainingDue.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Due Date (Optional) - ONLY when remainingDue > 0 */}
              {duesEnabled && displayRemainingDue > 0 && (
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                    Due Date <span className="text-grid">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={addDueDate}
                    onChange={(e) => setAddDueDate(e.target.value)}
                    className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
                  />
                </div>
              )}

              {/* Payment Mode */}
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                  Payment Mode {((!duesEnabled && feeNum > 0) || (duesEnabled && paidNum > 0)) ? '' : '(Not Required)'}
                </label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  disabled={duesEnabled && paidNum === 0}
                  className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                </select>
              </div>

              {/* WhatsApp Notification Consent Section */}
              <div className="border border-hairline p-3.5 bg-paper/60 space-y-2.5 font-mono text-xs">
                <div className="flex items-center justify-between border-b border-hairline pb-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-grid">WhatsApp Consent</span>
                  <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-gold/60 text-gold bg-gold/5 font-semibold">
                    Consent Not Verified (Default)
                  </span>
                </div>

                <p className="text-grid text-[10px] leading-relaxed">
                  New members default to Unverified. No consent is inferred from enrollment or phone number.
                </p>

                <label className="flex items-start gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={addRecordConsent}
                    onChange={(e) => setAddRecordConsent(e.target.checked)}
                    className="mt-0.5 text-forest accent-forest"
                  />
                  <span className="text-[11px] font-medium text-forest leading-tight">
                    Record Explicit WhatsApp Consent at Enrollment
                  </span>
                </label>

                {addRecordConsent && (
                  <div className="border border-forest/30 bg-forest/5 p-3 space-y-2.5 mt-2">
                    <div>
                      <label className="block font-mono text-[9px] uppercase text-grid mb-0.5">Consent Source</label>
                      <select
                        value={addConsentSource}
                        onChange={(e) => setAddConsentSource(e.target.value)}
                        className="w-full border border-hairline bg-paper px-2 py-1 text-xs focus:outline-none focus:border-forest appearance-none"
                      >
                        <option value="WALK_IN">Walk-in / In-person desk</option>
                        <option value="PAPER_FORM">Paper registration form</option>
                        <option value="DIGITAL_FORM">Digital intake form</option>
                        <option value="CUSTOMER_SERVICE">Member service desk</option>
                      </select>
                    </div>

                    <label className="flex items-start gap-2 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={addAffirmativeConsent}
                        onChange={(e) => setAddAffirmativeConsent(e.target.checked)}
                        className="mt-0.5 text-forest accent-forest"
                      />
                      <span className="text-[10px] text-forest leading-tight">
                        Member has explicitly confirmed agreement to receive gym membership and payment notifications on WhatsApp.
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {/* Inline Validation / Error Message */}
              {addError && (
                <div className="border border-red-500/20 bg-red-500/5 p-3 text-red-600 font-mono text-xs">
                  {addError}
                </div>
              )}

              <div className="flex gap-4 pt-4">
                <Button 
                  type="button" 
                  variant="outline" 
                  className="flex-1" 
                  onClick={() => { resetAddForm(); setShowAdd(false); }}
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
                <Button 
                  type="submit" 
                  className="flex-1"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Saving...' : 'Save Member'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingMember && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-lg w-full shadow-2xl max-h-[92vh] overflow-y-auto">
            <h3 className="font-display text-2xl uppercase mb-6 text-forest">Edit Member</h3>
            <form onSubmit={handleEdit} className="space-y-4 font-body">
              {/* PROFILE PHOTO at TOP of Edit Member form */}
              <MemberPhotoField
                currentPhotoUrl={editPhotoRemoved ? null : editPhotoPreview}
                memberName={editingMember.name}
                onPhotoSelected={(result) => {
                  setEditPhotoPreview(result.dataUri);
                  setEditPhotoDataUri(result.dataUri);
                  setEditPhotoRemoved(false);
                }}
                onPhotoRemoved={() => {
                  setEditPhotoPreview(null);
                  setEditPhotoDataUri(null);
                  setEditPhotoRemoved(true);
                }}
                disabled={isEditSubmitting}
              />

              {editError && (
                <div className="p-3 bg-coral/10 border border-coral text-coral text-xs font-mono">
                  ⚠️ {editError}
                </div>
              )}

              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Name</label>
                <input required name="name" defaultValue={editingMember.name} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Phone</label>
                <input required name="phone" type="tel" defaultValue={editingMember.phone} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
                <p className="font-mono text-[10px] text-amber-700 bg-amber-500/10 border border-amber-600/30 p-2 mt-1.5 leading-relaxed">
                  ⚠️ <strong>Notice:</strong> Changing the member&apos;s phone number will automatically invalidate prior WhatsApp consent and reset it to <em>Consent Not Verified</em>.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Plan</label>
                  <select name="plan" defaultValue={editingMember.plan} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none">
                    <option>Monthly</option>
                    <option>Quarterly</option>
                    <option>Half-Yearly</option>
                    <option>Annual</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Start Date</label>
                  <input required name="start_date" type="date" defaultValue={editingMember.start_date} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
                </div>
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Expiry Date</label>
                <input required name="expiry_date" type="date" defaultValue={editingMember.expiry_date} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
              </div>

              {/* WhatsApp Notification Consent Section */}
              <div className="border border-hairline p-4 bg-paper/60 space-y-3 font-mono text-xs mt-4">
                <div className="flex items-center justify-between border-b border-hairline pb-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-grid">WhatsApp Consent Status</span>
                  <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                    editingMember.whatsappConsentStatus === 'CONSENTED'
                      ? 'border-forest/40 bg-forest/5 text-forest'
                      : editingMember.whatsappConsentStatus === 'OPTED_OUT'
                      ? 'border-red-300 text-red-600 bg-red-50'
                      : 'border-amber-400 text-amber-700 bg-amber-50'
                  }`}>
                    {editingMember.whatsappConsentStatus === 'CONSENTED'
                      ? 'Consent Verified'
                      : editingMember.whatsappConsentStatus === 'OPTED_OUT'
                      ? 'Opted Out'
                      : 'Consent Not Verified'}
                  </span>
                </div>

                {consentActionSuccess && (
                  <div className="p-2 border border-forest/30 bg-forest/10 text-forest text-xs font-mono">
                    ✓ {consentActionSuccess}
                  </div>
                )}

                {consentActionError && (
                  <div className="p-2 border border-red-500/30 bg-red-500/10 text-red-600 text-xs font-mono">
                    {consentActionError}
                  </div>
                )}

                {editingMember.whatsappConsentStatus === 'CONSENTED' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-grid text-[10px] block">WHATSAPP NUMBER</span>
                        <span className="text-forest font-semibold">{editingMember.whatsappConsentPhone || editingMember.phone}</span>
                      </div>
                      <div>
                        <span className="text-grid text-[10px] block">CONSENT SOURCE</span>
                        <span className="text-forest font-semibold">{editingMember.whatsappConsentSource || 'Walk-in'}</span>
                      </div>
                      <div>
                        <span className="text-grid text-[10px] block">CONFIRMATION</span>
                        <span className="text-forest font-semibold">✓ Explicit Affirmative</span>
                      </div>
                      <div>
                        <span className="text-grid text-[10px] block">RECORDED ON</span>
                        <span className="text-forest font-semibold">
                          {editingMember.whatsappConsentAt ? formatHumanDate(editingMember.whatsappConsentAt) : 'Recorded'}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-hairline/60 flex items-center justify-between">
                      <span className="text-grid text-[10px]">Withdraw sending permission?</span>
                      <button
                        type="button"
                        disabled={consentActionLoading}
                        onClick={() => handleUpdateConsent(editingMember.id, 'OPTED_OUT')}
                        className="font-mono text-[10px] uppercase px-2.5 py-1 border border-coral/50 text-coral hover:bg-coral/10 transition-colors disabled:opacity-50"
                      >
                        {consentActionLoading ? 'Updating...' : 'Record Opt-Out'}
                      </button>
                    </div>
                  </div>
                ) : editingMember.whatsappConsentStatus === 'OPTED_OUT' ? (
                  <div className="space-y-3">
                    <div className="text-[11px] text-coral bg-coral/5 border border-coral/20 p-2.5 space-y-1">
                      <p className="font-semibold uppercase text-[10px]">Permission Withdrawn</p>
                      <p>
                        Withdrawn: {editingMember.whatsappConsentWithdrawnAt ? formatHumanDate(editingMember.whatsappConsentWithdrawnAt) : 'Recorded'}.
                        All automated WhatsApp reminders are blocked.
                      </p>
                    </div>

                    <div className="border border-hairline p-3 bg-paper space-y-2 text-[11px]">
                      <span className="font-semibold text-forest uppercase text-[10px] block">Record Member Re-Consent</span>
                      <p className="text-grid text-[10px]">If member explicitly requests to opt back in, record their affirmative confirmation:</p>
                      <div>
                        <label className="block font-mono text-[9px] uppercase text-grid mb-0.5">Consent Source</label>
                        <select
                          value={editConsentSource}
                          onChange={(e) => setEditConsentSource(e.target.value)}
                          className="w-full border border-hairline bg-transparent px-2 py-1 text-xs focus:outline-none focus:border-forest appearance-none"
                        >
                          <option value="WALK_IN">Walk-in / In-person desk</option>
                          <option value="PAPER_FORM">Paper registration form</option>
                          <option value="DIGITAL_FORM">Digital intake form</option>
                          <option value="CUSTOMER_SERVICE">Member service desk</option>
                        </select>
                      </div>
                      <label className="flex items-start gap-2 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={editAffirmativeConsent}
                          onChange={(e) => setEditAffirmativeConsent(e.target.checked)}
                          className="mt-0.5 text-forest accent-forest"
                        />
                        <span className="text-[10px] text-forest leading-tight">
                          Member has explicitly confirmed agreement to receive gym membership and payment notifications on WhatsApp.
                        </span>
                      </label>
                      <button
                        type="button"
                        disabled={!editAffirmativeConsent || consentActionLoading}
                        onClick={() => handleUpdateConsent(editingMember.id, 'CONSENTED', editAffirmativeConsent, editConsentSource)}
                        className="w-full font-mono text-[10px] uppercase py-1.5 border border-forest bg-forest text-paper hover:bg-forest/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed font-semibold mt-1"
                      >
                        {consentActionLoading ? 'Saving...' : 'Record Verified Re-Consent'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-grid text-[11px]">
                      Member has not granted explicit WhatsApp consent. Automated reminders cannot be sent.
                    </p>

                    <div className="border border-hairline p-3 bg-paper space-y-2 text-[11px]">
                      <span className="font-semibold text-forest uppercase text-[10px] block">Record Explicit Opt-In</span>
                      <div>
                        <label className="block font-mono text-[9px] uppercase text-grid mb-0.5">Consent Source</label>
                        <select
                          value={editConsentSource}
                          onChange={(e) => setEditConsentSource(e.target.value)}
                          className="w-full border border-hairline bg-transparent px-2 py-1 text-xs focus:outline-none focus:border-forest appearance-none"
                        >
                          <option value="WALK_IN">Walk-in / In-person desk</option>
                          <option value="PAPER_FORM">Paper registration form</option>
                          <option value="DIGITAL_FORM">Digital intake form</option>
                          <option value="CUSTOMER_SERVICE">Member service desk</option>
                        </select>
                      </div>
                      <label className="flex items-start gap-2 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={editAffirmativeConsent}
                          onChange={(e) => setEditAffirmativeConsent(e.target.checked)}
                          className="mt-0.5 text-forest accent-forest"
                        />
                        <span className="text-[10px] text-forest leading-tight">
                          Member has explicitly confirmed agreement to receive gym membership and payment notifications on WhatsApp.
                        </span>
                      </label>
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          disabled={!editAffirmativeConsent || consentActionLoading}
                          onClick={() => handleUpdateConsent(editingMember.id, 'CONSENTED', editAffirmativeConsent, editConsentSource)}
                          className="flex-1 font-mono text-[10px] uppercase py-1.5 border border-forest bg-forest text-paper hover:bg-forest/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed font-semibold"
                        >
                          {consentActionLoading ? 'Saving...' : 'Record Verified Consent'}
                        </button>
                        <button
                          type="button"
                          disabled={consentActionLoading}
                          onClick={() => handleUpdateConsent(editingMember.id, 'OPTED_OUT')}
                          className="font-mono text-[10px] uppercase px-3 py-1.5 border border-coral/40 text-coral hover:bg-coral/10 transition-colors disabled:opacity-40"
                        >
                          Opt-Out
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-4 pt-4">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setEditingMember(null)} disabled={isEditSubmitting}>Cancel</Button>
                <Button type="submit" className="flex-1" disabled={isEditSubmitting}>
                  {isEditSubmitting ? 'Updating...' : 'Update Member'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {memberToDelete && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-md w-full shadow-2xl">
            <h3 className="font-display text-2xl uppercase mb-6 text-forest">Archive Member</h3>
            <p className="font-body text-sm mb-6">This will hide the member from the active list while preserving their payment and message history. You can restore them later.</p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setMemberToDelete(null)}>Cancel</Button>
              <Button type="button" className="flex-1 bg-red-500 hover:bg-red-600 text-white border-0" onClick={handleDeleteConfirm}>Archive</Button>
            </div>
          </div>
        </div>
      )}

      {renewSuccess && (
        <div className="mb-6 border border-forest/30 bg-forest/10 p-3 sm:p-4 text-forest font-mono text-xs flex items-center justify-between animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <span>✓</span>
            <span>{renewSuccess}</span>
          </div>
          <button onClick={() => setRenewSuccess(null)} className="text-forest hover:text-forest/70 ml-2 font-bold p-1">✕</button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 mb-6">
        <input 
          type="text" 
          placeholder="SEARCH NAME OR PHONE..." 
          className="flex-1 border border-hairline bg-transparent px-3 sm:px-4 py-2 font-mono text-xs focus:outline-none focus:border-forest placeholder:text-grid/50"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select 
          className="border border-hairline bg-transparent px-3 sm:px-4 py-2 font-mono text-xs focus:outline-none focus:border-forest appearance-none w-full sm:w-auto sm:min-w-[160px]"
          value={filterStatus}
          onChange={(e) => handleFilterChange(e.target.value)}
        >
          <option value="All">ALL STATUS</option>
          <option value="Action Required">ACTION REQUIRED</option>
          <option value="Active">ACTIVE</option>
          <option value="Expiring Soon">EXPIRING SOON</option>
          <option value="Expired">EXPIRED</option>
          <option value="Archived">ARCHIVED</option>
        </select>
      </div>

      {filterStatus === 'Archived' && archivedError && (
        <div role="alert" className="mb-4 border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-500">
          <p>{archivedError}</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => void fetchArchivedMembers()}>
            Retry archived members
          </Button>
        </div>
      )}

      {/* Phone View (< sm): Compact Structured Mobile Row Block */}
      <div className="sm:hidden border border-hairline divide-y divide-hairline bg-paper">
        {loading ? (
          <div className="p-8 text-center font-mono text-xs text-grid">Loading members...</div>
        ) : filteredMembers.length === 0 ? (
          <div className="p-8 text-center font-body text-xs text-grid">{filterStatus === 'Archived' && archivedError ? 'Archived members are unavailable.' : 'No records found.'}</div>
        ) : (
          paginatedMembers.map((m) => {
            const isConsented = m.whatsappConsentStatus === 'CONSENTED';
            const isOptedOut = m.whatsappConsentStatus === 'OPTED_OUT';
            const consentShortLabel = isConsented ? 'Verified' : isOptedOut ? 'Opted Out' : 'Unverified';

            return (
              <div key={m.id} className="p-3 space-y-2 bg-paper">
                {/* Main Top Line: Member Identity (left) + Status Pill (right) */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <MemberIdentity member={m} size="sm" subtitle="phone" />
                  </div>
                  <div className="shrink-0 pt-0.5">
                    <StatusPill status={m.status} />
                  </div>
                </div>

                {/* Compact Info Strip: Plan | Expiry | Consent */}
                <div className="grid grid-cols-3 gap-2 py-1.5 px-2 bg-paper/60 border border-hairline/60 font-mono text-[11px] items-center">
                  <div className="min-w-0">
                    <span className="block text-[9px] uppercase text-grid tracking-wider">Plan</span>
                    <span className="text-forest font-medium truncate block">{m.plan}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[9px] uppercase text-grid tracking-wider">Expiry</span>
                    <span className="text-forest whitespace-nowrap block">{formatCompactDate(m.expiry_date)}</span>
                  </div>
                  <div className="min-w-0 text-right">
                    <span className="block text-[9px] uppercase text-grid tracking-wider">Consent</span>
                    <span className={`inline-block font-mono text-[9px] uppercase px-1.5 py-0.5 border font-semibold whitespace-nowrap ${
                      isConsented
                        ? 'border-forest/40 bg-forest/5 text-forest'
                        : isOptedOut
                        ? 'border-red-300 text-red-600 bg-red-50'
                        : 'border-amber-400 text-amber-700 bg-amber-50'
                    }`}>
                      {consentShortLabel}
                    </span>
                  </div>
                </div>

                {/* Compact Action Line */}
                <div className="flex items-center justify-end gap-3 pt-0.5">
                  {filterStatus === 'Archived' ? (
                    <button
                      type="button"
                      className="font-mono text-[10px] uppercase tracking-wider text-forest hover:text-forest/80 font-semibold underline py-1 px-1 cursor-pointer"
                      onClick={() => handleRestoreMember(m.id)}
                    >
                      Restore
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="font-mono text-[10px] uppercase tracking-wider text-forest hover:text-forest/80 font-semibold underline py-1 px-1 cursor-pointer"
                        onClick={() => openRenewalModal(m)}
                      >
                        Renew
                      </button>
                      <button
                        type="button"
                        className="font-mono text-[10px] uppercase tracking-wider text-grid hover:text-forest underline py-1 px-1 cursor-pointer font-medium"
                        onClick={() => {
                          setConsentActionError(null);
                          setConsentActionSuccess(null);
                          setEditAffirmativeConsent(false);
                          setEditConsentSource('WALK_IN');
                          setEditingMember(m);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="font-mono text-[10px] uppercase tracking-wider text-red-600 hover:text-red-700 underline py-1 px-1 cursor-pointer font-medium"
                        onClick={() => setMemberToDelete(m.id)}
                      >
                        Archive
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Tablet & Desktop View (>= sm): Desktop-Style Table Fitted to Tablet & Desktop */}
      <div className="hidden sm:block">
        <Table 
          columns={columns} 
          data={loading ? [] : paginatedMembers} 
          emptyMessage={filterStatus === 'Archived' && archivedError ? 'Archived members are unavailable.' : 'No records found.'}
          tableClassName="table-fixed xl:table-auto"
          containerClassName="sm:overflow-x-hidden xl:overflow-x-auto"
        />
      </div>

      {/* Numbered Pagination (25 per page on Phone, Tablet, Desktop) */}
      {!loading && filteredMembers.length > 0 && (
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={filteredMembers.length}
          pageSize={MEMBERS_PER_PAGE}
          onPageChange={setCurrentPage}
        />
      )}

      {renewingMember && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-md w-full shadow-2xl max-h-[92vh] overflow-y-auto">
            <h3 className="font-display text-2xl uppercase mb-6 text-forest">Renew Membership</h3>

            {/* Read-only Member Information at top */}
            <div className="border border-hairline p-4 bg-paper/50 mb-4 space-y-2 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">Member</span>
                <span className="font-semibold text-forest">{renewingMember.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">Current Plan</span>
                <span className="text-forest">{renewingMember.plan}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-grid uppercase text-[10px]">Current Expiry</span>
                <span className="text-forest">{formatDateDisplay(renewingMember.expiry_date)}</span>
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
                <span className={renewingMember.pending_dues > 0 ? 'text-coral font-semibold' : 'text-forest font-semibold'}>
                  ₹{renewingMember.pending_dues.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between border-t border-hairline/60 pt-1.5">
                <span className="text-grid uppercase text-[10px]">Member Type</span>
                <span className={`text-[11px] font-semibold ${
                  isEligibilityChecking
                    ? 'text-grid'
                    : renewalEligibility?.requiresManualReview
                    ? 'text-coral'
                    : renewalEligibility?.hasCycles
                    ? 'text-forest'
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
                  <strong className="text-coral font-semibold">₹{renewingMember.pending_dues.toLocaleString('en-IN')}</strong>{' '}
                  from before the MembershipCycle system.
                </p>
                <p className="text-xs font-body text-grid">
                  Existing dues must be reconciled before renewal. Unverified old dues cannot be combined with the new renewal fee. Please reconcile and settle previous dues in Payments first.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRenewingMember(null);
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
                    {formatDateDisplay(calculatePreviewExpiryDate(renewingMember.expiry_date, renewPlan))}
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
                {plansLoadError && (
                  <p className="text-amber-600 text-[11px] font-mono mt-1">
                    Plan pricing unavailable. Enter fee manually.
                  </p>
                )}
                {!plansLoadError && renewFeeInput !== '' && Number(renewFeeInput) === 0 && (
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
                  onClick={() => setRenewingMember(null)}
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
      )}

      {selectedMember && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex justify-end animate-in fade-in duration-200">
          <div className="bg-paper border-l border-hairline w-full sm:max-w-lg h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 max-w-full">
            <div className="p-4 sm:p-6 lg:p-8 border-b border-hairline flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 sm:gap-6 min-w-0">
                {selectedMember.photo_url ? (
                  <img src={selectedMember.photo_url} alt={selectedMember.name} className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 object-cover mix-blend-luminosity opacity-90 border border-hairline" />
                ) : (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 bg-forest/10 border border-hairline flex items-center justify-center font-mono text-lg font-bold text-forest">
                    {selectedMember.name ? selectedMember.name.trim().charAt(0).toUpperCase() : '?'}
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="font-display text-2xl sm:text-3xl uppercase text-forest truncate">{selectedMember.name}</h2>
                  <p className="font-mono text-xs text-grid mt-1 truncate">{selectedMember.phone}</p>
                  <div className="mt-3"><StatusPill status={selectedMember.status} /></div>
                </div>
              </div>
              <button className="text-grid hover:text-forest p-1 shrink-0" onClick={() => setSelectedMember(null)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>

            {renewSuccess && (
              <div className="mx-4 sm:mx-8 mt-4 border border-forest/30 bg-forest/10 p-3 text-forest font-mono text-xs flex items-center justify-between">
                <span>{renewSuccess}</span>
                <button onClick={() => setRenewSuccess(null)} className="text-forest hover:text-forest/70 ml-2 font-bold">✕</button>
              </div>
            )}
            
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
              <section>
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Plan Details</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">PLAN</p>
                    <p className="font-body text-forest mt-1">{selectedMember.plan}</p>
                  </div>
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">MEMBERSHIP STATUS</p>
                    <div className="mt-1">
                      <StatusPill status={selectedMember.status} />
                    </div>
                  </div>
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">START DATE</p>
                    <p className="font-body text-forest mt-1">{formatHumanDate(selectedMember.start_date)}</p>
                  </div>
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">EXPIRY DATE</p>
                    <p className="font-body text-forest mt-1">{formatHumanDate(selectedMember.expiry_date)}</p>
                  </div>
                </div>
              </section>

              <section>
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Billing & Dues</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">PENDING DUE</p>
                    <p className={`font-body font-semibold mt-1 ${selectedMember.pending_dues > 0 ? 'text-coral' : 'text-forest'}`}>
                      ₹{selectedMember.pending_dues.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">DUE DATE</p>
                    <p className="font-body text-forest mt-1">
                      {selectedMember.pending_dues > 0 && selectedMember.due_date
                        ? formatHumanDate(selectedMember.due_date)
                        : '—'}
                    </p>
                  </div>
                  <div className="border border-hairline p-4 bg-paper">
                    <p className="font-mono text-[10px] text-grid">DUE STATUS</p>
                    <div className="mt-1">
                      <StatusPill status={getDueStatus(selectedMember.pending_dues, selectedMember.due_date)} />
                    </div>
                  </div>
                </div>
              </section>

              <section>
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">WhatsApp Notification Consent</h3>
                <div className="border border-hairline p-4 bg-paper space-y-3 font-mono text-xs">
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <span className="text-grid uppercase text-[10px]">Consent Status</span>
                    <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                      selectedMember.whatsappConsentStatus === 'CONSENTED'
                        ? 'border-forest/40 bg-forest/5 text-forest'
                        : selectedMember.whatsappConsentStatus === 'OPTED_OUT'
                        ? 'border-red-300 text-red-600 bg-red-50'
                        : 'border-amber-400 text-amber-700 bg-amber-50'
                    }`}>
                      {selectedMember.whatsappConsentStatus === 'CONSENTED'
                        ? 'Consent Verified'
                        : selectedMember.whatsappConsentStatus === 'OPTED_OUT'
                        ? 'Opted Out'
                        : 'Consent Not Verified'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-[11px]">
                    <div>
                      <span className="text-[10px] text-grid block">CONSENT PHONE</span>
                      <span className="text-forest font-semibold">{selectedMember.whatsappConsentPhone || selectedMember.phone}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-grid block">SOURCE</span>
                      <span className="text-forest font-semibold">{selectedMember.whatsappConsentSource || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-grid block">RECORDED AT</span>
                      <span className="text-forest font-semibold">
                        {selectedMember.whatsappConsentAt ? formatHumanDate(selectedMember.whatsappConsentAt) : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-grid block">WITHDRAWN AT</span>
                      <span className="text-coral font-semibold">
                        {selectedMember.whatsappConsentWithdrawnAt ? formatHumanDate(selectedMember.whatsappConsentWithdrawnAt) : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-hairline/60">
                    <button
                      type="button"
                      onClick={() => {
                        setConsentActionError(null);
                        setConsentActionSuccess(null);
                        setEditAffirmativeConsent(false);
                        setEditConsentSource('WALK_IN');
                        setEditingMember(selectedMember);
                      }}
                      className="w-full font-mono text-[10px] uppercase py-1.5 border border-hairline text-forest hover:bg-forest/5 transition-colors font-semibold"
                    >
                      Manage Consent / Opt-Out
                    </button>
                  </div>
                </div>
              </section>

              <section className="pt-2">
                <Button 
                  className="w-full"
                  onClick={() => openRenewalModal(selectedMember)}
                >
                  Renew Membership
                </Button>
              </section>

              <section>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid">Payment History</h3>
                </div>

                {paymentsLoading ? (
                  <div className="border border-hairline p-4 text-center font-mono text-xs text-grid uppercase animate-pulse">
                    Loading payment history...
                  </div>
                ) : paymentsError ? (
                  <div className="border border-hairline p-4 text-center font-mono text-xs text-coral uppercase">
                    {paymentsError}
                  </div>
                ) : memberPayments.length === 0 ? (
                  <div className="border border-hairline p-4 text-center font-mono text-xs text-grid uppercase">
                    No payment history yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {memberPayments.map((p) => {
                      const displayStatus = 
                        p.status === 'Completed' ? 'PAID' :
                        p.status === 'Pending' ? 'PENDING' :
                        p.status === 'Failed' ? 'FAILED' : p.status;

                      return (
                        <div key={p.id} className="border border-hairline p-3 bg-paper hover:border-forest/30 transition-colors">
                          <div className="flex items-start justify-between">
                            <div>
                              <span className="font-mono text-xs font-semibold uppercase text-forest">
                                {formatHumanDate(p.date)}
                              </span>
                              <p className="font-mono text-[10px] text-grid uppercase mt-0.5">
                                {p.mode}
                              </p>
                            </div>
                            <div className="text-right">
                              <span className="font-mono text-xs font-bold text-forest">
                                ₹{p.amount.toLocaleString('en-IN')}
                              </span>
                              <div className="mt-1.5 flex items-center justify-end gap-2">
                                <StatusPill status={displayStatus} />
                                {p.status === 'Completed' && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedReceiptPayment(p)}
                                    className="font-mono text-[10px] uppercase underline text-forest hover:text-forest/70 font-semibold tracking-wider cursor-pointer"
                                  >
                                    Receipt
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    <div className="pt-2 text-right">
                      <button
                        type="button"
                        onClick={() => navigate('/payments')}
                        className="font-mono text-[11px] uppercase tracking-wider text-forest hover:underline font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>View all in Payments</span>
                        <span>→</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {selectedReceiptPayment && (
        <PaymentReceiptModal
          payment={selectedReceiptPayment}
          onClose={() => setSelectedReceiptPayment(null)}
        />
      )}
    </div>
  );
};
