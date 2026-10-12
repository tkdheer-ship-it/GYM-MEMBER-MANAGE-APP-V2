import React, { useState, useEffect, useMemo } from 'react';
import { useAppStore } from '../store';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { Table, Column } from '../components/Table';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { PaymentReceiptModal } from '../components/PaymentReceiptModal';
import { Pagination } from '../components/Pagination';
import { LoadMoreButton } from '../components/LoadMoreButton';
import { useDeviceTier } from '../hooks/useDeviceTier';
import { Payment } from '../types';
import { formatHumanDate, formatCompactDate, formatDisplayDate, isDueOverdue } from '../utils/dateUtils';
import { exportFilteredPaymentsToCsv } from '../utils/csvExport';
import { classifyPayment } from '../utils/paymentClassification';

export const Payments: React.FC = () => {
  const { members, refreshMembers } = useAppStore();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRecord, setShowRecord] = useState(false);
  const [selectedReceiptPayment, setSelectedReceiptPayment] = useState<Payment | null>(null);

  // Searchable member selector state
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [memberFilter, setMemberFilter] = useState<'PENDING_DUES' | 'ALL'>('PENDING_DUES');
  const [isListOpen, setIsListOpen] = useState<boolean>(true);
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const resetRecordModal = () => {
    setSelectedMemberId('');
    setSearchQuery('');
    setMemberFilter('PENDING_DUES');
    setIsListOpen(true);
    setSubmitError(null);
    setPaymentIdempotencyKey(crypto.randomUUID());
  };

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Payments table filtering state
  const [tableSearch, setTableSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [modeFilter, setModeFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  const hasActiveFilters =
    tableSearch.trim() !== '' ||
    statusFilter !== 'ALL' ||
    modeFilter !== 'ALL' ||
    fromDate !== '' ||
    toDate !== '';

  const handleResetFilters = () => {
    setTableSearch('');
    setStatusFilter('ALL');
    setModeFilter('ALL');
    setFromDate('');
    setToDate('');
  };

  const fetchPayments = async () => {
    try {
      const response = await fetch('/api/payments', {
        credentials: 'include'
      });
      
      if (!response.ok) {
        throw new Error('Failed to fetch payments');
      }
      
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response');
      }

      const data = await response.json();
      setPayments(data);
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPayments();
  }, []);

  const handleRecord = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    setSubmitError(null);

    const form = e.currentTarget;
    if (!form || !(form instanceof HTMLFormElement)) {
      setSubmitError('Form context not available.');
      setSubmitting(false);
      return;
    }
    const formData = new FormData(form);
    const memberId = selectedMemberId || (formData.get('member_id') as string);
    if (!memberId) {
      setSubmitError('Please select a member.');
      setSubmitting(false);
      return;
    }

    const payload = {
      member_id: memberId,
      amount: Number(formData.get('amount')),
      mode: formData.get('mode') as string,
      date: formData.get('date') as string,
      status: 'Completed'
    };

    try {
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': paymentIdempotencyKey
        },
        credentials: 'include',
        body: JSON.stringify(payload)
      });

      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response from server');
      }

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to record payment');
      }

      // Success: close form and refresh list
      resetRecordModal();
      setShowRecord(false);
      await fetchPayments();
      await refreshMembers();
    } catch (err: any) {
      setSubmitError(err.message || 'An error occurred recording payment');
    } finally {
      setSubmitting(false);
    }
  };

  // Compute stats
  const today = new Date().toISOString().split('T')[0];
  const thisMonth = new Date().toISOString().slice(0, 7); // YYYY-MM
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDate = now.getDate();

  const collectedToday = payments
    .filter(p => {
      if (p.status !== 'Completed') return false;
      const dateStr = p.date.split('T')[0];
      if (!dateStr) return false;
      const [year, month, day] = dateStr.split('-').map(Number);
      return year === currentYear && (month - 1) === currentMonth && day === currentDate;
    })
    .reduce((sum, p) => sum + p.amount, 0);
  const collectedThisMonth = payments
    .filter(p => p.date.startsWith(thisMonth) && p.status === 'Completed')
    .reduce((sum, p) => sum + p.amount, 0);
  const pendingDues = members.reduce((sum, m) => sum + m.pending_dues, 0);

  // Searchable member selector computations
  const selectedMember = members.find(m => m.id === selectedMemberId);
  const duesMembersCount = members.filter(m => m.pending_dues > 0).length;

  const filteredMembers = members.filter(m => {
    // 1. Dues filter
    if (memberFilter === 'PENDING_DUES' && m.pending_dues <= 0) {
      return false;
    }
    // 2. Search query (case-insensitive name or phone)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const nameMatch = m.name.toLowerCase().includes(q);
      const phoneMatch = m.phone ? m.phone.toLowerCase().includes(q) : false;
      if (!nameMatch && !phoneMatch) {
        return false;
      }
    }
    return true;
  });

  const sortedMembers = [...filteredMembers].sort((a, b) => {
    if (memberFilter === 'PENDING_DUES') {
      if (b.pending_dues !== a.pending_dues) {
        return b.pending_dues - a.pending_dues;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    } else {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
  });

  // Filter payments based on table filters
  const filteredPayments = payments.filter((p) => {
    // 1. Search member or phone (case-insensitive)
    if (tableSearch.trim()) {
      const q = tableSearch.toLowerCase().trim();
      const memberName = (p.member?.name || '').toLowerCase();
      const memberPhone = (p.member?.phone || '').toLowerCase();
      if (!memberName.includes(q) && !memberPhone.includes(q)) {
        return false;
      }
    }

    // 2. Status filter
    if (statusFilter !== 'ALL' && p.status !== statusFilter) {
      return false;
    }

    // 3. Mode filter
    if (modeFilter !== 'ALL' && p.mode !== modeFilter) {
      return false;
    }

    // 4. Date range filter (direct YYYY-MM-DD comparison, timezone-free)
    const pDate = (p.date || '').split('T')[0];
    if (fromDate && pDate < fromDate) {
      return false;
    }
    if (toDate && pDate > toDate) {
      return false;
    }

    return true;
  });

  const tier = useDeviceTier();
  const [phoneTabletCount, setPhoneTabletCount] = useState<number>(tier === 'phone' ? 10 : 15);
  const [desktopPage, setDesktopPage] = useState<number>(1);

  // Reset pagination when table filters change or device tier switches
  useEffect(() => {
    setDesktopPage(1);
    setPhoneTabletCount(tier === 'phone' ? 10 : 15);
  }, [tableSearch, statusFilter, modeFilter, fromDate, toDate, tier]);

  const totalDesktopPages = Math.max(1, Math.ceil(filteredPayments.length / 25));
  const desktopItems = useMemo(() => {
    const start = (desktopPage - 1) * 25;
    return filteredPayments.slice(start, start + 25);
  }, [filteredPayments, desktopPage]);

  const phoneTabletItems = useMemo(() => {
    return filteredPayments.slice(0, phoneTabletCount);
  }, [filteredPayments, phoneTabletCount]);

  // Filtered summary metrics
  const filteredTotalCollected = filteredPayments
    .filter(p => p.status === 'Completed')
    .reduce((sum, p) => sum + p.amount, 0);

  const filteredCompletedCount = filteredPayments.filter(p => p.status === 'Completed').length;
  const filteredPendingCount = filteredPayments.filter(p => p.status === 'Pending').length;
  const filteredFailedCount = filteredPayments.filter(p => p.status === 'Failed').length;

  const handleExportCsv = () => {
    if (filteredPayments.length === 0) return;
    exportFilteredPaymentsToCsv(filteredPayments, fromDate, toDate);
  };

  const columns: Column<Payment>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (p) => (
        <span className="font-mono text-[11px] sm:text-xs whitespace-nowrap">
          {formatDisplayDate(p.date)}
        </span>
      )
    },
    {
      key: 'member',
      header: 'Member',
      render: (p) => p.member ? (
        <MemberIdentity member={p.member} size="sm" />
      ) : (
        <span className="font-body text-xs text-grid">Unknown</span>
      )
    },
    {
      key: 'payment_for',
      header: 'Payment For',
      render: (p) => {
        const { displayUpper } = classifyPayment(p);
        const shortDisplay = 
          displayUpper === 'MEMBERSHIP RENEWAL' ? 'Renewal' :
          displayUpper === 'NEW MEMBERSHIP' ? 'New Member' :
          displayUpper === 'DUE PAYMENT' ? 'Due' :
          displayUpper === 'MEMBERSHIP PAYMENT' ? 'Membership' :
          displayUpper;
        return (
          <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 border border-forest/20 bg-forest/5 text-forest font-mono text-[9px] sm:text-[10px] uppercase tracking-wider rounded whitespace-nowrap">
            <span className="md:hidden">{shortDisplay}</span>
            <span className="hidden md:inline">{displayUpper}</span>
          </span>
        );
      }
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (p) => <span className="font-mono font-semibold text-xs sm:text-sm whitespace-nowrap">₹{p.amount.toLocaleString('en-IN')}</span>
    },
    {
      key: 'mode',
      header: 'Mode',
      render: (p) => <span className="font-mono text-[10px] sm:text-xs uppercase">{p.mode}</span>
    },
    {
      key: 'receipt',
      header: 'Receipt',
      render: (p) => {
        if (p.status === 'Completed') {
          return (
            <button
              type="button"
              onClick={() => setSelectedReceiptPayment(p)}
              className="font-mono text-[10px] uppercase underline text-forest hover:text-forest/70 font-semibold tracking-wider transition-colors cursor-pointer py-0.5 px-1 sm:py-1 sm:px-1.5 whitespace-nowrap"
            >
              <span className="md:hidden">View</span>
              <span className="hidden md:inline">Receipt</span>
            </button>
          );
        }
        return '-';
      }
    }
  ];

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
        <PageHeader 
          title="Payments" 
          description="Track revenue and record new transactions."
        />
        <div className="p-12 text-center text-grid font-mono text-sm uppercase">
          Loading payments...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
        <PageHeader 
          title="Payments" 
          description="Track revenue and record new transactions."
        />
        <div className="p-12 text-center text-red-500 font-mono text-sm uppercase">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
      <PageHeader 
        title="Payments" 
        description="Track revenue and record new transactions."
        action={<Button onClick={() => { resetRecordModal(); setShowRecord(true); }}>Record Payment</Button>}
      />

      {showRecord && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-5 sm:p-8 max-w-md w-full shadow-2xl max-h-[92vh] overflow-y-auto">
            <h3 className="font-display text-2xl uppercase mb-6 text-forest">Record Payment</h3>
            {submitError && <div className="mb-4 text-red-500 text-sm font-mono">{submitError}</div>}
            <form onSubmit={handleRecord} className="space-y-4 font-body">
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">
                  Member <span className="text-coral">*</span>
                </label>

                {/* Filter Selector: PENDING DUES / ALL */}
                <div className="grid grid-cols-2 border border-hairline p-0.5 bg-paper mb-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMemberFilter('PENDING_DUES');
                      setIsListOpen(true);
                    }}
                    className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                      memberFilter === 'PENDING_DUES'
                        ? 'bg-forest text-paper font-semibold shadow-sm'
                        : 'text-grid hover:text-forest'
                    }`}
                  >
                    Pending Dues
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMemberFilter('ALL');
                      setIsListOpen(true);
                    }}
                    className={`py-1.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                      memberFilter === 'ALL'
                        ? 'bg-forest text-paper font-semibold shadow-sm'
                        : 'text-grid hover:text-forest'
                    }`}
                  >
                    All
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search member by name or phone..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setIsListOpen(true);
                    }}
                    onFocus={() => setIsListOpen(true)}
                    className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest"
                  />
                  {selectedMember && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMemberId('');
                        setSearchQuery('');
                        setIsListOpen(true);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-mono text-grid hover:text-forest underline"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Scrollable Member List */}
                {isListOpen && (
                  <div className="mt-1 max-h-44 overflow-y-auto border border-hairline divide-y divide-hairline bg-paper">
                    {sortedMembers.length === 0 ? (
                      <div className="p-3 text-center text-xs font-mono text-grid">
                        {memberFilter === 'PENDING_DUES' && duesMembersCount === 0
                          ? 'No members with pending dues'
                          : 'No members found'}
                      </div>
                    ) : (
                      sortedMembers.map((m) => {
                        const isOverdue = isDueOverdue(m.pending_dues, m.due_date);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setSelectedMemberId(m.id);
                              setSearchQuery(m.name);
                              setIsListOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 text-xs hover:bg-forest/5 flex items-center justify-between transition-colors ${
                              selectedMemberId === m.id ? 'bg-forest/10 font-semibold' : ''
                            }`}
                          >
                            <div>
                              <div className="font-semibold text-forest">{m.name}</div>
                              <div className="font-mono text-[10px] text-grid">{m.phone}</div>
                            </div>
                            <div className="text-right font-mono text-xs">
                              {m.pending_dues > 0 ? (
                                <div className="text-forest">
                                  Due ₹{m.pending_dues.toLocaleString('en-IN')}{' '}
                                  <span className={isOverdue ? 'text-coral font-semibold' : 'text-grid'}>
                                    · {isOverdue ? 'OVERDUE' : (m.due_date ? formatHumanDate(m.due_date) : 'PENDING')}
                                  </span>
                                </div>
                              ) : (
                                <div className="text-grid">
                                  Due ₹0
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                <input type="hidden" name="member_id" value={selectedMemberId} />

                {/* Below Selector: Current Due */}
                {selectedMember ? (
                  <div className="mt-2 p-2 border border-hairline bg-paper/50 flex justify-between items-center text-xs font-mono">
                    <span className="text-grid">
                      Selected: <strong className="text-forest">{selectedMember.name}</strong>
                    </span>
                    <span className={selectedMember.pending_dues > 0 ? 'text-coral font-semibold flex items-center gap-1.5' : 'text-forest font-semibold'}>
                      <span>Current Due: ₹{selectedMember.pending_dues.toLocaleString('en-IN')}</span>
                      {selectedMember.pending_dues > 0 && (
                        <span className="text-[10px]">
                          · {isDueOverdue(selectedMember.pending_dues, selectedMember.due_date)
                            ? 'OVERDUE'
                            : (selectedMember.due_date ? `Due ${formatHumanDate(selectedMember.due_date)}` : 'PENDING')}
                        </span>
                      )}
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] font-mono text-grid">
                    Please select a member above
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Amount (₹)</label>
                  <input required name="amount" type="number" min="0" className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1">Mode</label>
                  <select name="mode" className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest appearance-none">
                    <option>UPI</option>
                    <option>Cash</option>
                    <option>Card</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-grid mb-1">Date</label>
                <input required name="date" type="date" defaultValue={today} className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest" />
              </div>
              <div className="flex gap-4 pt-4">
                <Button type="button" variant="outline" className="flex-1" onClick={() => { resetRecordModal(); setShowRecord(false); }}>Cancel</Button>
                <Button type="submit" className="flex-1" disabled={submitting}>
                  {submitting ? 'Recording...' : 'Record'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 sm:gap-6 mb-6 sm:mb-8">
        <StatCard title="Collected Today" value={`₹${collectedToday.toLocaleString('en-IN')}`} />
        <StatCard title="This Month" value={`₹${collectedThisMonth.toLocaleString('en-IN')}`} />
        <StatCard title="Pending Dues" value={`₹${pendingDues.toLocaleString('en-IN')}`} highlight={pendingDues > 0} />
      </div>

      {/* Filters Bar */}
      <div className="border border-hairline bg-paper p-3 mb-4">
        {/* Phone Only Filters View (< sm) */}
        <div className="sm:hidden space-y-3">
          {/* Search field */}
          <div>
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search member or phone..."
              className="w-full h-9 border border-hairline bg-paper px-3 font-mono text-xs text-forest placeholder:text-grid/60 focus:outline-none focus:border-forest"
            />
          </div>

          {/* Status & Mode Filter Dropdowns */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full h-9 border border-hairline bg-paper px-2.5 font-mono text-xs uppercase text-forest focus:outline-none focus:border-forest cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="Completed">Completed</option>
                <option value="Pending">Pending</option>
                <option value="Failed">Failed</option>
              </select>
            </div>
            <div>
              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value)}
                className="w-full h-9 border border-hairline bg-paper px-2.5 font-mono text-xs uppercase text-forest focus:outline-none focus:border-forest cursor-pointer"
              >
                <option value="ALL">All Modes</option>
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Card">Card</option>
              </select>
            </div>
          </div>

          {/* FROM DATE */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">
              FROM DATE
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full h-9 border border-hairline bg-paper px-3 font-mono text-xs text-forest focus:outline-none focus:border-forest"
            />
          </div>

          {/* TO DATE */}
          <div>
            <label className="block font-mono text-[10px] uppercase text-grid mb-1">
              TO DATE
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full h-9 border border-hairline bg-paper px-3 font-mono text-xs text-forest focus:outline-none focus:border-forest"
            />
          </div>

          {/* Action Buttons: RESET & EXPORT CSV */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasActiveFilters}
              className="w-full h-9 border border-hairline px-3 font-mono text-xs uppercase tracking-wider transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:bg-forest hover:text-paper cursor-pointer font-medium text-center"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredPayments.length === 0}
              className="w-full h-9 border border-hairline px-3 font-mono text-xs uppercase tracking-wider transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:bg-forest hover:text-paper cursor-pointer font-medium text-center"
              title={filteredPayments.length === 0 ? 'No payments to export' : 'Export filtered payments to CSV'}
            >
              Export CSV
            </button>
          </div>
        </div>

        {/* Tablet & Desktop View (>= sm): Approved Layout Unchanged */}
        <div className="hidden sm:flex flex-col lg:flex-row lg:items-center gap-3">
          {/* Search field */}
          <div className="w-full lg:flex-1 min-w-0">
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search member or phone..."
              className="w-full border border-hairline bg-paper px-3 py-1.5 font-mono text-xs text-forest placeholder:text-grid/60 focus:outline-none focus:border-forest"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status filter */}
            <div className="flex-1 sm:flex-initial min-w-[120px]">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full border border-hairline bg-paper px-2.5 py-1.5 font-mono text-xs uppercase text-forest focus:outline-none focus:border-forest cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="Completed">Completed</option>
                <option value="Pending">Pending</option>
                <option value="Failed">Failed</option>
              </select>
            </div>

            {/* Mode filter */}
            <div className="flex-1 sm:flex-initial min-w-[120px]">
              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value)}
                className="w-full border border-hairline bg-paper px-2.5 py-1.5 font-mono text-xs uppercase text-forest focus:outline-none focus:border-forest cursor-pointer"
              >
                <option value="ALL">All Modes</option>
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Card">Card</option>
              </select>
            </div>

            {/* Date range */}
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
                <span className="font-mono text-[10px] uppercase text-grid">From</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full sm:w-auto border border-hairline bg-paper px-2 py-1 font-mono text-xs text-forest focus:outline-none focus:border-forest"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
                <span className="font-mono text-[10px] uppercase text-grid">To</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full sm:w-auto border border-hairline bg-paper px-2 py-1 font-mono text-xs text-forest focus:outline-none focus:border-forest"
                />
              </div>
            </div>

            {/* Reset button */}
            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasActiveFilters}
              className="border border-hairline px-3 py-1.5 font-mono text-xs uppercase tracking-wider transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:bg-forest hover:text-paper cursor-pointer"
            >
              Reset
            </button>

            {/* Export CSV button */}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredPayments.length === 0}
              className="border border-hairline px-3 py-1.5 font-mono text-xs uppercase tracking-wider transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:bg-forest hover:text-paper cursor-pointer"
              title={filteredPayments.length === 0 ? 'No payments to export' : 'Export filtered payments to CSV'}
            >
              Export CSV
            </button>
          </div>
        </div>
      </div>

      {/* Filtered Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 border border-hairline bg-paper/60 mb-6">
        <div>
          <span className="font-mono text-[10px] uppercase text-grid block">Total Collected</span>
          <span className="font-mono text-base font-bold text-forest">₹{filteredTotalCollected.toLocaleString('en-IN')}</span>
        </div>
        <div>
          <span className="font-mono text-[10px] uppercase text-grid block">Completed</span>
          <span className="font-mono text-base font-bold text-forest">{filteredCompletedCount}</span>
        </div>
        <div>
          <span className="font-mono text-[10px] uppercase text-grid block">Pending</span>
          <span className={`font-mono text-base font-bold ${filteredPendingCount > 0 ? 'text-coral' : 'text-forest'}`}>{filteredPendingCount}</span>
        </div>
        <div>
          <span className="font-mono text-[10px] uppercase text-grid block">Failed</span>
          <span className={`font-mono text-base font-bold ${filteredFailedCount > 0 ? 'text-red-600' : 'text-forest'}`}>{filteredFailedCount}</span>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h3 className="font-display text-xl uppercase text-forest">Recent Transactions</h3>
        <Button
          variant="outline"
          className="!px-3 !py-1.5 self-start sm:self-auto"
          onClick={handleExportCsv}
          disabled={filteredPayments.length === 0}
        >
          Export CSV
        </Button>
      </div>

      {filteredPayments.length === 0 ? (
        <div className="border border-hairline p-12 text-center">
          <p className="font-mono text-sm uppercase text-grid mb-2">No payments found.</p>
          <p className="text-forest/70 text-sm">
            {hasActiveFilters ? 'No transactions match the selected filters.' : 'Transactions will appear here once recorded.'}
          </p>
        </div>
      ) : (
        <>
          {/* Phone View (< sm): Structured 2-Line Compact Transaction Row */}
          <div className="sm:hidden border border-hairline divide-y divide-hairline bg-paper">
            {phoneTabletItems.map((p) => {
              const { displayUpper } = classifyPayment(p);
              const shortDisplay = 
                displayUpper === 'MEMBERSHIP RENEWAL' ? 'Renewal' :
                displayUpper === 'NEW MEMBERSHIP' ? 'New Member' :
                displayUpper === 'DUE PAYMENT' ? 'Due' :
                displayUpper === 'MEMBERSHIP PAYMENT' ? 'Membership' :
                displayUpper;

              return (
                <div key={p.id} className="p-3 space-y-2 bg-paper">
                  {/* Line 1: Member Identity (left) & Date (right) */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {p.member ? (
                        <MemberIdentity member={p.member} size="sm" subtitle="phone" />
                      ) : (
                        <span className="font-body text-xs text-grid">Unknown Member</span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-grid font-medium whitespace-nowrap shrink-0">
                      {formatCompactDate(p.date)}
                    </span>
                  </div>

                  {/* Line 2: Payment For | Mode | Amount | Receipt */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-hairline/60 font-mono text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-block px-1.5 py-0.5 border border-forest/20 bg-forest/5 text-forest text-[9px] uppercase tracking-wider rounded font-medium whitespace-nowrap truncate">
                        {shortDisplay}
                      </span>
                      <span className="px-1.5 py-0.5 bg-paper/80 border border-hairline text-grid text-[9px] uppercase tracking-wider rounded font-medium whitespace-nowrap shrink-0">
                        {p.mode}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                      <span className="font-mono font-bold text-xs text-forest whitespace-nowrap tabular-nums">
                        ₹{p.amount.toLocaleString('en-IN')}
                      </span>
                      {p.status === 'Completed' ? (
                        <button
                          type="button"
                          onClick={() => setSelectedReceiptPayment(p)}
                          className="font-mono text-[10px] uppercase underline text-forest hover:text-forest/70 font-semibold tracking-wider transition-colors cursor-pointer py-0.5 px-1.5 whitespace-nowrap bg-forest/5 border border-forest/20 rounded"
                        >
                          Receipt
                        </button>
                      ) : (
                        <span className="font-mono text-[10px] text-coral uppercase px-1 py-0.5">
                          {p.status}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Phone Load More */}
          <div className="sm:hidden">
            <LoadMoreButton
              currentCount={phoneTabletCount}
              totalCount={filteredPayments.length}
              step={10}
              onLoadMore={() => setPhoneTabletCount(prev => prev + 10)}
              itemLabel="transactions"
            />
          </div>

          {/* Tablet & Desktop View (>= sm): Approved Table Fitted to Tablet & Desktop */}
          <div className="hidden sm:block">
            <Table columns={columns} data={tier === 'desktop' ? desktopItems : phoneTabletItems} />
            {tier === 'desktop' ? (
              <Pagination
                currentPage={desktopPage}
                totalPages={totalDesktopPages}
                totalItems={filteredPayments.length}
                pageSize={25}
                onPageChange={setDesktopPage}
              />
            ) : (
              <LoadMoreButton
                currentCount={phoneTabletCount}
                totalCount={filteredPayments.length}
                step={15}
                onLoadMore={() => setPhoneTabletCount(prev => prev + 15)}
                itemLabel="transactions"
              />
            )}
          </div>
        </>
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
