import React, { useState, useEffect, useMemo } from 'react';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { StatusPill } from '../components/StatusPill';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { formatHumanDate, formatCompactDate, formatDisplayDate } from '../utils/dateUtils';
import { Download, Search, RefreshCw, FilterX } from 'lucide-react';
import { Pagination } from '../components/Pagination';
import { LoadMoreButton } from '../components/LoadMoreButton';
import { useDeviceTier } from '../hooks/useDeviceTier';
import { BUSINESS_TIME_ZONE, calendarDateInZone } from '../utils/calendarDate';

type ReportTab = 'MEMBERS' | 'PAYMENTS' | 'DUES';

interface MemberReportItem {
  id: string;
  name: string;
  phone: string;
  photo_url?: string;
  plan: string;
  status: string;
  start_date: string;
  expiry_date: string;
  pending_dues: number;
  due_date?: string | null;
}

interface PaymentReportItem {
  id: string;
  amount: number;
  mode: string;
  date: string;
  status: string;
  receipt_url?: string | null;
  cycleId?: string | null;
  memberId: string;
  member?: {
    id: string;
    name: string;
    phone: string;
  } | null;
}

interface DuesReportItem {
  id: string;
  name: string;
  phone: string;
  plan: string;
  pending_dues: number;
  due_date?: string | null;
  dueStatus: 'OVERDUE' | 'PENDING';
  expiry_date: string;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '""';
    let str = String(val);
    if (/^[=+\-@]/.test(str)) {
      str = `'${str}`;
    }
    const escaped = str.replace(/"/g, '""');
    return `"${escaped}"`;
  };

  const csvContent = [
    headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
    ...rows.map(row => row.map(escapeCell).join(','))
  ].join('\r\n');

  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const Reports: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ReportTab>('MEMBERS');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Raw data from endpoints
  const [memberMetrics, setMemberMetrics] = useState({
    totalMembers: 0,
    activeMembers: 0,
    expiredMembers: 0,
    expiringSoonMembers: 0
  });
  const [membersList, setMembersList] = useState<MemberReportItem[]>([]);

  const [paymentMetrics, setPaymentMetrics] = useState({
    totalCollected: 0,
    transactionCount: 0,
    cashCollected: 0,
    upiCollected: 0,
    cardCollected: 0
  });
  const [paymentsList, setPaymentsList] = useState<PaymentReportItem[]>([]);

  const [duesMetrics, setDuesMetrics] = useState({
    totalOutstandingDues: 0,
    membersWithDues: 0,
    overdueDues: 0,
    pendingDues: 0
  });
  const [duesList, setDuesList] = useState<DuesReportItem[]>([]);

  // Member Report Filters
  const [memberSearch, setMemberSearch] = useState<string>('');
  const [memberStatusFilter, setMemberStatusFilter] = useState<string>('ALL');
  const [memberPlanFilter, setMemberPlanFilter] = useState<string>('ALL');

  // Payment Report Filters
  const [paymentSearch, setPaymentSearch] = useState<string>('');
  const [paymentModeFilter, setPaymentModeFilter] = useState<string>('ALL');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>('ALL');
  const [paymentFromDate, setPaymentFromDate] = useState<string>('');
  const [paymentToDate, setPaymentToDate] = useState<string>('');

  // Dues Report Filters
  const [duesSearch, setDuesSearch] = useState<string>('');
  const [duesStatusFilter, setDuesStatusFilter] = useState<string>('ALL');

  const fetchReportsData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [membersRes, paymentsRes, duesRes] = await Promise.all([
        fetch('/api/reports/members'),
        fetch('/api/reports/payments'),
        fetch('/api/reports/dues')
      ]);

      if (!membersRes.ok || !paymentsRes.ok || !duesRes.ok) {
        throw new Error('Failed to load report data from server.');
      }

      const membersData = await membersRes.json();
      const paymentsData = await paymentsRes.json();
      const duesData = await duesRes.json();

      setMemberMetrics(membersData.metrics || {
        totalMembers: 0,
        activeMembers: 0,
        expiredMembers: 0,
        expiringSoonMembers: 0
      });
      setMembersList(membersData.members || []);

      setPaymentMetrics(paymentsData.metrics || {
        totalCollected: 0,
        transactionCount: 0,
        cashCollected: 0,
        upiCollected: 0,
        cardCollected: 0
      });
      setPaymentsList(paymentsData.payments || []);

      setDuesMetrics(duesData.metrics || {
        totalOutstandingDues: 0,
        membersWithDues: 0,
        overdueDues: 0,
        pendingDues: 0
      });
      setDuesList(duesData.members || []);
    } catch (err: any) {
      console.error('Error fetching reports:', err);
      setError(err.message || 'An error occurred while loading reports.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchReportsData();
  }, []);

  // Distinct plans for member filter
  const distinctPlans = useMemo(() => {
    const plans = new Set<string>();
    membersList.forEach(m => {
      if (m.plan) plans.add(m.plan);
    });
    return Array.from(plans);
  }, [membersList]);

  // Filtered Members
  const filteredMembers = useMemo(() => {
    return membersList.filter(m => {
      if (memberSearch.trim()) {
        const q = memberSearch.toLowerCase();
        const matchesName = m.name?.toLowerCase().includes(q);
        const matchesPhone = m.phone?.toLowerCase().includes(q);
        if (!matchesName && !matchesPhone) return false;
      }
      if (memberStatusFilter !== 'ALL' && m.status !== memberStatusFilter) {
        return false;
      }
      if (memberPlanFilter !== 'ALL' && m.plan !== memberPlanFilter) {
        return false;
      }
      return true;
    });
  }, [membersList, memberSearch, memberStatusFilter, memberPlanFilter]);

  // Filtered Payments
  const filteredPayments = useMemo(() => {
    return paymentsList.filter(p => {
      if (paymentSearch.trim()) {
        const q = paymentSearch.toLowerCase();
        const memberName = p.member?.name?.toLowerCase() || '';
        const memberPhone = p.member?.phone?.toLowerCase() || '';
        if (!memberName.includes(q) && !memberPhone.includes(q)) return false;
      }
      if (paymentModeFilter !== 'ALL' && p.mode !== paymentModeFilter) {
        return false;
      }
      if (paymentStatusFilter !== 'ALL' && p.status !== paymentStatusFilter) {
        return false;
      }
      const paymentDateYmd = (p.date || '').slice(0, 10);
      if (paymentFromDate && paymentDateYmd < paymentFromDate) {
        return false;
      }
      if (paymentToDate && paymentDateYmd > paymentToDate) {
        return false;
      }
      return true;
    });
  }, [paymentsList, paymentSearch, paymentModeFilter, paymentStatusFilter, paymentFromDate, paymentToDate]);

  // Filtered Dues
  const filteredDues = useMemo(() => {
    return duesList.filter(d => {
      if (duesSearch.trim()) {
        const q = duesSearch.toLowerCase();
        const matchesName = d.name?.toLowerCase().includes(q);
        const matchesPhone = d.phone?.toLowerCase().includes(q);
        if (!matchesName && !matchesPhone) return false;
      }
      if (duesStatusFilter !== 'ALL' && d.dueStatus !== duesStatusFilter) {
        return false;
      }
      return true;
    });
  }, [duesList, duesSearch, duesStatusFilter]);

  const tier = useDeviceTier();

  // Pagination states for Members Report
  const [memberPage, setMemberPage] = useState<number>(1);
  const [memberCount, setMemberCount] = useState<number>(tier === 'phone' ? 10 : 15);

  useEffect(() => {
    setMemberPage(1);
    setMemberCount(tier === 'phone' ? 10 : 15);
  }, [memberSearch, memberStatusFilter, memberPlanFilter, tier]);

  const totalMemberPages = Math.max(1, Math.ceil(filteredMembers.length / 25));
  const desktopMembers = useMemo(() => {
    const start = (memberPage - 1) * 25;
    return filteredMembers.slice(start, start + 25);
  }, [filteredMembers, memberPage]);
  const phoneTabletMembers = useMemo(() => {
    return filteredMembers.slice(0, memberCount);
  }, [filteredMembers, memberCount]);
  const displayedMembers = tier === 'desktop' ? desktopMembers : phoneTabletMembers;

  // Pagination states for Payments Report
  const [paymentPage, setPaymentPage] = useState<number>(1);
  const [paymentCount, setPaymentCount] = useState<number>(tier === 'phone' ? 10 : 15);

  useEffect(() => {
    setPaymentPage(1);
    setPaymentCount(tier === 'phone' ? 10 : 15);
  }, [paymentSearch, paymentModeFilter, paymentStatusFilter, paymentFromDate, paymentToDate, tier]);

  const totalPaymentPages = Math.max(1, Math.ceil(filteredPayments.length / 25));
  const desktopPayments = useMemo(() => {
    const start = (paymentPage - 1) * 25;
    return filteredPayments.slice(start, start + 25);
  }, [filteredPayments, paymentPage]);
  const phoneTabletPayments = useMemo(() => {
    return filteredPayments.slice(0, paymentCount);
  }, [filteredPayments, paymentCount]);
  const displayedPayments = tier === 'desktop' ? desktopPayments : phoneTabletPayments;

  // Pagination states for Dues Report
  const [duesPage, setDuesPage] = useState<number>(1);
  const [duesCount, setDuesCount] = useState<number>(tier === 'phone' ? 10 : 15);

  useEffect(() => {
    setDuesPage(1);
    setDuesCount(tier === 'phone' ? 10 : 15);
  }, [duesSearch, duesStatusFilter, tier]);

  const totalDuesPages = Math.max(1, Math.ceil(filteredDues.length / 25));
  const desktopDues = useMemo(() => {
    const start = (duesPage - 1) * 25;
    return filteredDues.slice(start, start + 25);
  }, [filteredDues, duesPage]);
  const phoneTabletDues = useMemo(() => {
    return filteredDues.slice(0, duesCount);
  }, [filteredDues, duesCount]);
  const displayedDues = tier === 'desktop' ? desktopDues : phoneTabletDues;

  // Handle CSV Export
  const handleExportCsv = () => {
    const todayStr = calendarDateInZone(new Date(), BUSINESS_TIME_ZONE);

    if (activeTab === 'MEMBERS') {
      const headers = ['Member Name', 'Phone', 'Plan', 'Status', 'Start Date', 'Expiry Date', 'Pending Due (INR)'];
      const rows = filteredMembers.map(m => [
        m.name || '',
        m.phone || '',
        m.plan || '',
        m.status || '',
        m.start_date || '',
        m.expiry_date || '',
        m.pending_dues || 0
      ]);
      downloadCsv(`member-report-${todayStr}.csv`, headers, rows);
    } else if (activeTab === 'PAYMENTS') {
      const headers = ['Date', 'Member Name', 'Phone', 'Amount (INR)', 'Payment Mode', 'Status', 'Receipt URL'];
      const rows = filteredPayments.map(p => [
        p.date || '',
        p.member?.name || '',
        p.member?.phone || '',
        p.amount || 0,
        p.mode || '',
        p.status || '',
        p.receipt_url || ''
      ]);
      downloadCsv(`payment-report-${todayStr}.csv`, headers, rows);
    } else if (activeTab === 'DUES') {
      const headers = ['Member Name', 'Phone', 'Plan', 'Pending Due (INR)', 'Due Date', 'Due Status'];
      const rows = filteredDues.map(d => [
        d.name || '',
        d.phone || '',
        d.plan || '',
        d.pending_dues || 0,
        d.due_date || '',
        d.dueStatus || ''
      ]);
      downloadCsv(`dues-report-${todayStr}.csv`, headers, rows);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <PageHeader 
          title="REPORTS" 
          description="Gym performance, revenue analytics, and member lifecycle reports." 
        />
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0 pb-4 sm:pb-0">
          <Button
            variant="outline"
            onClick={fetchReportsData}
            disabled={isLoading}
            className="flex items-center gap-2 text-xs !px-3 !py-2"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            Refresh
          </Button>
          <Button
            onClick={handleExportCsv}
            disabled={isLoading || (
              activeTab === 'MEMBERS' ? filteredMembers.length === 0 :
              activeTab === 'PAYMENTS' ? filteredPayments.length === 0 :
              filteredDues.length === 0
            )}
            className="flex items-center gap-2 text-xs !px-3 !py-2"
          >
            <Download size={14} />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-hairline font-mono text-xs uppercase tracking-wider overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('MEMBERS')}
          className={`px-4 sm:px-6 py-2.5 sm:py-3 font-semibold transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'MEMBERS'
              ? 'border-forest text-forest bg-forest/5'
              : 'border-transparent text-grid hover:text-forest'
          }`}
        >
          MEMBERS
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PAYMENTS')}
          className={`px-4 sm:px-6 py-2.5 sm:py-3 font-semibold transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'PAYMENTS'
              ? 'border-forest text-forest bg-forest/5'
              : 'border-transparent text-grid hover:text-forest'
          }`}
        >
          PAYMENTS
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('DUES')}
          className={`px-4 sm:px-6 py-2.5 sm:py-3 font-semibold transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'DUES'
              ? 'border-forest text-forest bg-forest/5'
              : 'border-transparent text-grid hover:text-forest'
          }`}
        >
          DUES
        </button>
      </div>

      {/* Error state */}
      {error && (
        <div className="border border-coral/30 bg-coral/5 p-4 text-coral font-mono text-xs flex items-center justify-between">
          <span>{error}</span>
          <button 
            onClick={fetchReportsData} 
            className="underline hover:text-coral/80 uppercase tracking-widest text-[10px]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading indicator */}
      {isLoading && (
        <div className="p-12 text-center border border-hairline bg-paper text-grid font-mono text-xs uppercase tracking-widest">
          Loading report data...
        </div>
      )}

      {!isLoading && !error && (
        <>
          {/* ==================================================== */}
          {/* TAB 1: MEMBERS REPORT                                */}
          {/* ==================================================== */}
          {activeTab === 'MEMBERS' && (
            <div className="space-y-6">
              {/* Stat Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <StatCard 
                  title="Total Members" 
                  value={memberMetrics.totalMembers} 
                />
                <StatCard 
                  title="Active Members" 
                  value={memberMetrics.activeMembers} 
                />
                <StatCard 
                  title="Expired Members" 
                  value={memberMetrics.expiredMembers}
                  highlight={memberMetrics.expiredMembers > 0}
                />
                <StatCard 
                  title="Expiring Soon" 
                  value={memberMetrics.expiringSoonMembers} 
                />
              </div>

              {/* Filters */}
              <div className="border border-hairline p-4 bg-paper/50 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
                <div className="flex flex-col sm:flex-row gap-3 flex-1">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
                    <input
                      type="text"
                      placeholder="Search member name or phone..."
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono"
                    />
                  </div>
                  <select
                    value={memberStatusFilter}
                    onChange={(e) => setMemberStatusFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono uppercase"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="Active">Active</option>
                    <option value="Expiring Soon">Expiring Soon</option>
                    <option value="Expired">Expired</option>
                  </select>
                  <select
                    value={memberPlanFilter}
                    onChange={(e) => setMemberPlanFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono uppercase"
                  >
                    <option value="ALL">All Plans</option>
                    {distinctPlans.map(plan => (
                      <option key={plan} value={plan}>{plan}</option>
                    ))}
                  </select>
                </div>
                {(memberSearch || memberStatusFilter !== 'ALL' || memberPlanFilter !== 'ALL') && (
                  <button
                    onClick={() => {
                      setMemberSearch('');
                      setMemberStatusFilter('ALL');
                      setMemberPlanFilter('ALL');
                    }}
                    className="flex items-center gap-1.5 text-[11px] font-mono text-grid hover:text-coral transition-colors shrink-0"
                  >
                    <FilterX size={12} />
                    Reset Filters
                  </button>
                )}
              </div>

              {/* Table */}
              <div className="border border-hairline overflow-x-auto bg-paper">
                <div className="p-3 border-b border-hairline bg-paper/30 flex justify-between items-center text-xs font-mono text-grid">
                  <span>Filtered: {filteredMembers.length} of {memberMetrics.totalMembers} members</span>
                </div>

                {/* Phone View (< sm): Compact Structured Mobile Row Block */}
                <div className="sm:hidden divide-y divide-hairline">
                  {filteredMembers.length === 0 ? (
                    <div className="p-8 text-center text-grid font-mono text-xs">
                      No members match current filters.
                    </div>
                  ) : (
                    phoneTabletMembers.map((m) => (
                      <div key={m.id} className="p-3 space-y-2 bg-paper">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <MemberIdentity member={m} size="sm" subtitle="phone" />
                          </div>
                          <div className="shrink-0 pt-0.5">
                            <StatusPill status={m.status} />
                          </div>
                        </div>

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
                            <span className="block text-[9px] uppercase text-grid tracking-wider">Pending Due</span>
                            <span className={`font-semibold whitespace-nowrap block ${m.pending_dues > 0 ? 'text-coral' : 'text-forest'}`}>
                              ₹{m.pending_dues.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Phone Load More */}
                <div className="sm:hidden">
                  <LoadMoreButton
                    currentCount={memberCount}
                    totalCount={filteredMembers.length}
                    step={10}
                    onLoadMore={() => setMemberCount(prev => prev + 10)}
                    itemLabel="members"
                  />
                </div>

                {/* Tablet & Desktop View (>= sm): Approved Table Unchanged */}
                <table className="hidden sm:table w-full text-left border-collapse font-body text-xs">
                  <thead>
                    <tr className="border-b border-hairline font-mono text-[9px] sm:text-[10px] uppercase tracking-wider text-grid bg-paper/60 whitespace-nowrap">
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Member</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Phone</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Plan</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Status</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Start Date</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Expiry Date</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 text-right">Pending Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredMembers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-grid font-mono text-xs">
                          No members match current filters.
                        </td>
                      </tr>
                    ) : (
                      displayedMembers.map((m) => (
                        <tr key={m.id} className="hover:bg-forest/5 transition-colors">
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-medium text-forest">
                            <MemberIdentity member={m} size="sm" subtitle="none" />
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">{m.phone}</td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">{m.plan}</td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">
                            <StatusPill status={m.status} />
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">
                            {formatDisplayDate(m.start_date)}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">
                            {formatDisplayDate(m.expiry_date)}
                          </td>
                          <td className={`py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-right font-semibold whitespace-nowrap ${m.pending_dues > 0 ? 'text-coral' : 'text-forest'}`}>
                            ₹{m.pending_dues.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {/* Desktop Pagination / Tablet Load More */}
                <div className="hidden sm:block">
                  {tier === 'desktop' ? (
                    <div className="px-3 border-t border-hairline bg-paper">
                      <Pagination
                        currentPage={memberPage}
                        totalPages={totalMemberPages}
                        totalItems={filteredMembers.length}
                        pageSize={25}
                        onPageChange={setMemberPage}
                      />
                    </div>
                  ) : (
                    <div className="border-t border-hairline bg-paper">
                      <LoadMoreButton
                        currentCount={memberCount}
                        totalCount={filteredMembers.length}
                        step={15}
                        onLoadMore={() => setMemberCount(prev => prev + 15)}
                        itemLabel="members"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* TAB 2: PAYMENTS REPORT                               */}
          {/* ==================================================== */}
          {activeTab === 'PAYMENTS' && (
            <div className="space-y-6">
              {/* Stat Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
                <StatCard 
                  title="Total Collected" 
                  value={`₹${paymentMetrics.totalCollected.toLocaleString('en-IN')}`} 
                  highlight={true}
                />
                <StatCard 
                  title="Transactions" 
                  value={paymentMetrics.transactionCount} 
                />
                <StatCard 
                  title="Cash Collected" 
                  value={`₹${paymentMetrics.cashCollected.toLocaleString('en-IN')}`} 
                />
                <StatCard 
                  title="UPI Collected" 
                  value={`₹${paymentMetrics.upiCollected.toLocaleString('en-IN')}`} 
                />
                <StatCard 
                  title="Card Collected" 
                  value={`₹${paymentMetrics.cardCollected.toLocaleString('en-IN')}`} 
                />
              </div>

              {/* Filters */}
              <div className="border border-hairline p-4 bg-paper/50 space-y-3">
                {/* Top Row: Search, Payment Mode, Payment Status */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 lg:col-span-1">
                    <label className="block text-[10px] font-mono uppercase tracking-wider text-grid mb-1">
                      Search Member
                    </label>
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
                      <input
                        type="text"
                        placeholder="Member name or phone..."
                        value={paymentSearch}
                        onChange={(e) => setPaymentSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono h-9"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase tracking-wider text-grid mb-1">
                      Payment Mode
                    </label>
                    <select
                      value={paymentModeFilter}
                      onChange={(e) => setPaymentModeFilter(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono uppercase h-9"
                    >
                      <option value="ALL">All Modes</option>
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="Card">Card</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase tracking-wider text-grid mb-1">
                      Payment Status
                    </label>
                    <select
                      value={paymentStatusFilter}
                      onChange={(e) => setPaymentStatusFilter(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono uppercase h-9"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="Completed">Completed</option>
                      <option value="Pending">Pending</option>
                      <option value="Failed">Failed</option>
                    </select>
                  </div>
                </div>

                {/* Bottom Row: From Date, To Date, Reset Filters */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-hairline/60 items-end">
                  <div>
                    <label className="block text-[10px] font-mono uppercase tracking-wider text-grid mb-1">
                      FROM DATE
                    </label>
                    <input
                      type="date"
                      title="From date"
                      value={paymentFromDate}
                      onChange={(e) => setPaymentFromDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono h-9"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase tracking-wider text-grid mb-1">
                      TO DATE
                    </label>
                    <input
                      type="date"
                      title="To date"
                      value={paymentToDate}
                      onChange={(e) => setPaymentToDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono h-9"
                    />
                  </div>

                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentSearch('');
                        setPaymentModeFilter('ALL');
                        setPaymentStatusFilter('ALL');
                        setPaymentFromDate('');
                        setPaymentToDate('');
                      }}
                      className={`w-full h-9 flex items-center justify-center gap-2 px-4 text-xs font-mono tracking-wider uppercase border transition-colors ${
                        paymentSearch || paymentModeFilter !== 'ALL' || paymentStatusFilter !== 'ALL' || paymentFromDate || paymentToDate
                          ? 'border-forest text-forest bg-forest/5 hover:bg-forest/10 hover:border-forest'
                          : 'border-hairline text-grid/70 hover:text-forest hover:border-forest bg-transparent'
                      }`}
                    >
                      <FilterX size={14} />
                      <span>RESET FILTERS</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Table */}
              <div className="border border-hairline overflow-x-auto bg-paper">
                <div className="p-3 border-b border-hairline bg-paper/30 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 text-xs font-mono text-grid">
                  <span>Filtered: {filteredPayments.length} of {paymentsList.length} transactions</span>
                  <span>
                    Filtered Sum:{' '}
                    <strong className="text-forest">
                      ₹{filteredPayments.filter(p => p.status === 'Completed').reduce((sum, p) => sum + p.amount, 0).toLocaleString('en-IN')}
                    </strong>
                  </span>
                </div>

                {/* Phone View (< sm): Structured 2-Line Mobile Row Block */}
                <div className="sm:hidden divide-y divide-hairline">
                  {filteredPayments.length === 0 ? (
                    <div className="p-8 text-center text-grid font-mono text-xs">
                      No transactions match current filters.
                    </div>
                  ) : (
                    phoneTabletPayments.map((p) => (
                      <div key={p.id} className="p-3 space-y-2 bg-paper">
                        {/* Line 1: Member Identity (left) & Date (right) */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {p.member ? (
                              <MemberIdentity member={p.member} size="sm" />
                            ) : (
                              <span className="font-body text-xs text-grid">Unknown Member</span>
                            )}
                          </div>
                          <span className="font-mono text-xs text-grid font-medium whitespace-nowrap shrink-0">
                            {formatCompactDate(p.date)}
                          </span>
                        </div>

                        {/* Line 2: Payment Mode | Status | Amount | Receipt */}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-hairline/60 font-mono text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.5 bg-paper/80 border border-hairline text-grid text-[9px] uppercase tracking-wider rounded font-medium whitespace-nowrap shrink-0">
                              {p.mode}
                            </span>
                            <div className="shrink-0">
                              <StatusPill status={p.status} />
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                            <span className="font-mono font-bold text-xs text-forest whitespace-nowrap tabular-nums">
                              ₹{p.amount.toLocaleString('en-IN')}
                            </span>
                            {p.receipt_url ? (
                              <a
                                href={p.receipt_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-[10px] uppercase underline text-forest hover:text-forest/70 font-semibold tracking-wider whitespace-nowrap bg-forest/5 border border-forest/20 px-1.5 py-0.5 rounded"
                              >
                                Receipt
                              </a>
                            ) : (
                              <span className="font-mono text-[10px] text-grid">—</span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Phone Load More */}
                <div className="sm:hidden">
                  <LoadMoreButton
                    currentCount={paymentCount}
                    totalCount={filteredPayments.length}
                    step={10}
                    onLoadMore={() => setPaymentCount(prev => prev + 10)}
                    itemLabel="transactions"
                  />
                </div>

                {/* Tablet & Desktop View (>= sm): Approved Table Unchanged */}
                <table className="hidden sm:table w-full text-left border-collapse font-body text-xs">
                  <thead>
                    <tr className="border-b border-hairline font-mono text-[9px] sm:text-[10px] uppercase tracking-wider text-grid bg-paper/60 whitespace-nowrap">
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Date</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Member</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 text-right">Amount</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Payment Mode</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Status</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredPayments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-grid font-mono text-xs">
                          No transactions match current filters.
                        </td>
                      </tr>
                    ) : (
                      displayedPayments.map((p) => (
                        <tr key={p.id} className="hover:bg-forest/5 transition-colors">
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">
                            {formatDisplayDate(p.date)}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-medium text-forest">
                            {p.member ? (
                              <MemberIdentity member={p.member} size="sm" />
                            ) : (
                              <div>—</div>
                            )}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-right font-semibold text-forest whitespace-nowrap text-xs sm:text-sm">
                            ₹{p.amount.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid uppercase text-[10px] sm:text-xs">{p.mode}</td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">
                            <StatusPill status={p.status} />
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-right text-grid">
                            {p.receipt_url ? (
                              <a
                                href={p.receipt_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-forest underline hover:text-forest/70 whitespace-nowrap"
                              >
                                View
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {/* Desktop Pagination / Tablet Load More */}
                <div className="hidden sm:block">
                  {tier === 'desktop' ? (
                    <div className="px-3 border-t border-hairline bg-paper">
                      <Pagination
                        currentPage={paymentPage}
                        totalPages={totalPaymentPages}
                        totalItems={filteredPayments.length}
                        pageSize={25}
                        onPageChange={setPaymentPage}
                      />
                    </div>
                  ) : (
                    <div className="border-t border-hairline bg-paper">
                      <LoadMoreButton
                        currentCount={paymentCount}
                        totalCount={filteredPayments.length}
                        step={15}
                        onLoadMore={() => setPaymentCount(prev => prev + 15)}
                        itemLabel="transactions"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* TAB 3: DUES REPORT                                   */}
          {/* ==================================================== */}
          {activeTab === 'DUES' && (
            <div className="space-y-6">
              {/* Stat Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <StatCard 
                  title="Total Outstanding Dues" 
                  value={`₹${duesMetrics.totalOutstandingDues.toLocaleString('en-IN')}`}
                  highlight={duesMetrics.totalOutstandingDues > 0}
                />
                <StatCard 
                  title="Members With Dues" 
                  value={duesMetrics.membersWithDues} 
                />
                <StatCard 
                  title="Pending Dues" 
                  value={`₹${duesMetrics.pendingDues.toLocaleString('en-IN')}`} 
                />
                <StatCard 
                  title="Overdue Dues" 
                  value={`₹${duesMetrics.overdueDues.toLocaleString('en-IN')}`} 
                />
              </div>

              {/* Filters */}
              <div className="border border-hairline p-4 bg-paper/50 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
                <div className="flex flex-col sm:flex-row gap-3 flex-1">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
                    <input
                      type="text"
                      placeholder="Search member name or phone..."
                      value={duesSearch}
                      onChange={(e) => setDuesSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono"
                    />
                  </div>
                  <select
                    value={duesStatusFilter}
                    onChange={(e) => setDuesStatusFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-hairline bg-transparent focus:outline-none focus:border-forest font-mono uppercase"
                  >
                    <option value="ALL">All Dues</option>
                    <option value="PENDING">Pending Only</option>
                    <option value="OVERDUE">Overdue Only</option>
                  </select>
                </div>
                {(duesSearch || duesStatusFilter !== 'ALL') && (
                  <button
                    onClick={() => {
                      setDuesSearch('');
                      setDuesStatusFilter('ALL');
                    }}
                    className="flex items-center gap-1.5 text-[11px] font-mono text-grid hover:text-coral transition-colors shrink-0"
                  >
                    <FilterX size={12} />
                    Reset Filters
                  </button>
                )}
              </div>

              {/* Table */}
              <div className="border border-hairline overflow-x-auto bg-paper">
                <div className="p-3 border-b border-hairline bg-paper/30 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 text-xs font-mono text-grid">
                  <span>Filtered: {filteredDues.length} of {duesMetrics.membersWithDues} members with dues</span>
                  <span>
                    Total Due:{' '}
                    <strong className="text-coral">
                      ₹{filteredDues.reduce((sum, d) => sum + d.pending_dues, 0).toLocaleString('en-IN')}
                    </strong>
                  </span>
                </div>

                {/* Phone View (< sm): Compact Structured Mobile Row Block */}
                <div className="sm:hidden divide-y divide-hairline">
                  {filteredDues.length === 0 ? (
                    <div className="p-8 text-center text-grid font-mono text-xs">
                      No dues match current filters.
                    </div>
                  ) : (
                    phoneTabletDues.map((d) => (
                      <div key={d.id} className="p-3 space-y-2 bg-paper">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <MemberIdentity member={{ id: d.id, name: d.name, phone: d.phone }} size="sm" subtitle="phone" />
                          </div>
                          <div className="shrink-0 pt-0.5">
                            <StatusPill status={d.dueStatus} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 py-1.5 px-2 bg-paper/60 border border-hairline/60 font-mono text-[11px] items-center">
                          <div className="min-w-0">
                            <span className="block text-[9px] uppercase text-grid tracking-wider">Plan</span>
                            <span className="text-forest font-medium truncate block">{d.plan}</span>
                          </div>
                          <div className="min-w-0">
                            <span className="block text-[9px] uppercase text-grid tracking-wider">Due Date</span>
                            <span className="text-forest whitespace-nowrap block">{formatCompactDate(d.due_date)}</span>
                          </div>
                          <div className="min-w-0 text-right">
                            <span className="block text-[9px] uppercase text-grid tracking-wider">Pending Due</span>
                            <span className="font-semibold text-coral whitespace-nowrap block">
                              ₹{d.pending_dues.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Phone Load More */}
                <div className="sm:hidden">
                  <LoadMoreButton
                    currentCount={duesCount}
                    totalCount={filteredDues.length}
                    step={10}
                    onLoadMore={() => setDuesCount(prev => prev + 10)}
                    itemLabel="dues"
                  />
                </div>

                {/* Tablet & Desktop View (>= sm): Approved Table Unchanged */}
                <table className="hidden sm:table w-full text-left border-collapse font-body text-xs">
                  <thead>
                    <tr className="border-b border-hairline font-mono text-[9px] sm:text-[10px] uppercase tracking-wider text-grid bg-paper/60 whitespace-nowrap">
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Member</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Phone</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Plan</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 text-right">Pending Due</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Due Date</th>
                      <th className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">Due Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredDues.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-grid font-mono text-xs">
                          No dues match current filters.
                        </td>
                      </tr>
                    ) : (
                      displayedDues.map((d) => (
                        <tr key={d.id} className="hover:bg-forest/5 transition-colors">
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-medium text-forest">
                            <MemberIdentity member={{ id: d.id, name: d.name, phone: d.phone }} size="sm" subtitle="none" />
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">{d.phone}</td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">{d.plan}</td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-right font-semibold text-coral whitespace-nowrap text-xs sm:text-sm">
                            ₹{d.pending_dues.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3 font-mono text-grid text-[11px] sm:text-xs whitespace-nowrap">
                            {formatDisplayDate(d.due_date)}
                          </td>
                          <td className="py-2 px-2 sm:py-2.5 sm:px-3 lg:p-3">
                            <StatusPill status={d.dueStatus} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {/* Desktop Pagination / Tablet Load More */}
                <div className="hidden sm:block">
                  {tier === 'desktop' ? (
                    <div className="px-3 border-t border-hairline bg-paper">
                      <Pagination
                        currentPage={duesPage}
                        totalPages={totalDuesPages}
                        totalItems={filteredDues.length}
                        pageSize={25}
                        onPageChange={setDuesPage}
                      />
                    </div>
                  ) : (
                    <div className="border-t border-hairline bg-paper">
                      <LoadMoreButton
                        currentCount={duesCount}
                        totalCount={filteredDues.length}
                        step={15}
                        onLoadMore={() => setDuesCount(prev => prev + 15)}
                        itemLabel="dues"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
