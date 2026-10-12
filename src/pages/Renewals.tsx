import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, Search, X } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { Table, Column } from '../components/Table';
import { StatusPill } from '../components/StatusPill';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { RenewalModal } from '../components/RenewalModal';
import { Pagination } from '../components/Pagination';
import { LoadMoreButton } from '../components/LoadMoreButton';
import { useDeviceTier } from '../hooks/useDeviceTier';
import { Member, MembershipPlan } from '../types';
import { formatHumanDate, formatCompactDate, formatDisplayDate } from '../utils/dateUtils';
import { useAppStore } from '../store';

type FilterTab = 'ALL' | 'EXPIRING SOON' | 'EXPIRED';

export const Renewals: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { refreshMembers: refreshStoreMembers } = useAppStore();

  const [members, setMembers] = useState<Member[]>([]);
  const [membershipPlans, setMembershipPlans] = useState<MembershipPlan[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState<string>('');
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');

  const [renewingMember, setRenewingMember] = useState<Member | null>(null);
  const [renewSuccess, setRenewSuccess] = useState<string | null>(null);

  const fetchMembers = async () => {
    try {
      const res = await fetch('/api/members', { credentials: 'include' });
      if (!res.ok) {
        throw new Error('Failed to fetch members');
      }
      const data: Member[] = await res.json();
      setMembers(data);
      setError(null);
    } catch (err) {
      console.error('Error fetching members for renewals:', err);
      setError('Unable to load member renewal queue.');
    } finally {
      setLoading(false);
    }
  };

  const fetchMembershipPlans = async () => {
    try {
      const res = await fetch('/api/membership-plans', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setMembershipPlans(data);
      }
    } catch (err) {
      console.error('Failed to load membership plans:', err);
    }
  };

  useEffect(() => {
    fetchMembers();
    fetchMembershipPlans();
  }, []);

  // Handle URL query parameter ?renewMemberId=...
  useEffect(() => {
    const renewMemberId = searchParams.get('renewMemberId');
    if (renewMemberId && members.length > 0) {
      const target = members.find(m => m.id === renewMemberId);
      if (target) {
        setRenewingMember(target);
        // Clean query parameter after opening
        const newParams = new URLSearchParams(searchParams);
        newParams.delete('renewMemberId');
        setSearchParams(newParams, { replace: true });
      }
    }
  }, [searchParams, members, setSearchParams]);

  // Auto-dismiss renewal success toast
  useEffect(() => {
    if (renewSuccess) {
      const timer = setTimeout(() => {
        setRenewSuccess(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [renewSuccess]);

  // Summary counts based on canonical lifecycle status
  const expiringSoonCount = useMemo(() => {
    return members.filter(m => m.status === 'Expiring Soon').length;
  }, [members]);

  const expiredCount = useMemo(() => {
    return members.filter(m => m.status === 'Expired').length;
  }, [members]);

  const totalAttentionCount = expiringSoonCount + expiredCount;

  // Filtered members for the renewal queue
  const filteredMembers = useMemo(() => {
    const trimmedSearch = search.trim().toLowerCase();
    const hasSearch = trimmedSearch.length > 0;

    return members.filter(member => {
      // 1. Search matching
      if (hasSearch) {
        const matchesName = member.name.toLowerCase().includes(trimmedSearch);
        const matchesPhone = member.phone ? member.phone.includes(trimmedSearch) : false;
        if (!matchesName && !matchesPhone) return false;
      }

      // 2. Lifecycle Status / Filter tab matching
      if (filterTab === 'EXPIRING SOON') {
        return member.status === 'Expiring Soon';
      }
      if (filterTab === 'EXPIRED') {
        return member.status === 'Expired';
      }

      // Filter tab is 'ALL'
      if (hasSearch) {
        // If searching specifically, allow gym staff to locate any member
        return true;
      }
      // By default without search, show only members requiring renewal attention
      return member.status === 'Expiring Soon' || member.status === 'Expired';
    });
  }, [members, search, filterTab]);

  const tier = useDeviceTier();
  const [phoneTabletCount, setPhoneTabletCount] = useState<number>(tier === 'phone' ? 10 : 15);
  const [desktopPage, setDesktopPage] = useState<number>(1);

  // Reset pagination when search query or filter tab changes or device tier switches
  useEffect(() => {
    setDesktopPage(1);
    setPhoneTabletCount(tier === 'phone' ? 10 : 15);
  }, [search, filterTab, tier]);

  const totalDesktopPages = Math.max(1, Math.ceil(filteredMembers.length / 25));
  const desktopItems = useMemo(() => {
    const start = (desktopPage - 1) * 25;
    return filteredMembers.slice(start, start + 25);
  }, [filteredMembers, desktopPage]);

  const phoneTabletItems = useMemo(() => {
    return filteredMembers.slice(0, phoneTabletCount);
  }, [filteredMembers, phoneTabletCount]);

  const handleOpenRenewal = (member: Member) => {
    setRenewingMember(member);
  };

  const handleRenewalSuccess = async () => {
    setRenewSuccess('Membership renewed successfully.');
    await fetchMembers();
    refreshStoreMembers?.();
  };

  const columns: Column<Member>[] = [
    {
      key: 'member',
      header: 'Member',
      render: (m) => <MemberIdentity member={m} subtitle="phone" size="sm" />
    },
    {
      key: 'plan',
      header: 'Plan',
      render: (m) => (
        <span className="font-mono text-xs uppercase text-forest font-medium whitespace-nowrap">
          {m.plan || 'Monthly'}
        </span>
      )
    },
    {
      key: 'expiry',
      header: 'Expiry Date',
      render: (m) => (
        <span className="font-mono text-xs whitespace-nowrap">
          {formatDisplayDate(m.expiry_date)}
        </span>
      )
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusPill status={m.status} />
    },
    {
      key: 'previous_due',
      header: 'Previous Due',
      render: (m) => (
        <span className={`font-mono text-xs whitespace-nowrap ${
          m.pending_dues > 0 ? 'text-coral font-semibold' : 'text-forest/50'
        }`}>
          ₹{m.pending_dues.toLocaleString('en-IN')}
        </span>
      )
    },
    {
      key: 'action',
      header: 'Action',
      render: (m) => (
        <Button
          size="sm"
          variant="primary"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenRenewal(m);
          }}
          className="font-mono text-[10px] sm:text-xs uppercase py-1 px-3 whitespace-nowrap"
        >
          Renew
        </Button>
      )
    }
  ];

  if (loading) {
    return (
      <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-300">
        <PageHeader 
          title="RENEWALS" 
          description="Membership renewal queue"
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 animate-pulse">
          <div className="h-24 bg-paper border border-hairline" />
          <div className="h-24 bg-paper border border-hairline" />
          <div className="h-24 bg-paper border border-hairline" />
        </div>
        <div className="h-64 border border-hairline bg-paper animate-pulse flex items-center justify-center font-mono text-xs text-grid uppercase">
          Loading renewal queue...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6 lg:space-y-8 animate-in fade-in duration-300">
      <PageHeader 
        title="RENEWALS" 
        description="Membership renewal queue"
      />

      {/* Success Notification */}
      {renewSuccess && (
        <div className="border border-forest/30 bg-forest/5 text-forest px-4 py-3 flex items-center justify-between text-xs sm:text-sm font-mono animate-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2">
            <span className="font-bold">✓</span>
            <span>{renewSuccess}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setRenewSuccess(null)} 
            className="text-forest hover:text-forest/70 font-bold ml-2 p-1"
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      {error && (
        <div className="border border-coral/30 bg-coral/5 text-coral px-4 py-3 text-xs sm:text-sm font-mono">
          {error}
        </div>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard 
          title="Expiring Soon" 
          value={expiringSoonCount} 
          subtitle="Within next 7 days"
        />
        <StatCard 
          title="Expired" 
          value={expiredCount} 
          subtitle="Past due memberships"
        />
        <StatCard 
          title="Total Renewal Attention" 
          value={totalAttentionCount} 
          highlight
          subtitle="Requires staff follow-up"
        />
      </div>

      {/* Search & Filters Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-paper">
        {/* Search */}
        <div className="relative flex-1 min-w-0 max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
          <input
            type="text"
            placeholder="Search member name / phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full border border-hairline bg-paper pl-9 pr-8 py-2 text-xs sm:text-sm font-body text-forest placeholder:text-grid/70 focus:outline-none focus:border-forest"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-grid hover:text-forest p-1"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Filters Tabs */}
        <div className="flex items-center border border-hairline p-0.5 bg-paper shrink-0">
          {(['ALL', 'EXPIRING SOON', 'EXPIRED'] as FilterTab[]).map((tab) => {
            const isActive = filterTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterTab(tab)}
                className={`px-3 py-1.5 font-mono text-[10px] sm:text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-forest text-paper font-semibold shadow-sm'
                    : 'text-grid hover:text-forest'
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>
      </div>

      {/* Renewal Queue Content */}
      {filteredMembers.length === 0 ? (
        <div className="border border-hairline bg-paper p-8 sm:p-12 text-center">
          <div className="w-12 h-12 mx-auto mb-3 bg-forest/5 border border-forest/20 flex items-center justify-center text-forest">
            <RefreshCw size={22} className="opacity-70" />
          </div>
          <h3 className="font-display text-lg uppercase tracking-wider text-forest mb-1 font-bold">
            No Renewals Required
          </h3>
          <p className="font-body text-xs sm:text-sm text-grid max-w-sm mx-auto">
            {search.trim() || filterTab !== 'ALL'
              ? 'No members match the current search or filter criteria.'
              : 'All memberships are currently up to date.'}
          </p>
        </div>
      ) : (
        <>
          {/* Phone View (< md): Compact Queue Card Rows */}
          <div className="md:hidden border border-hairline divide-y divide-hairline bg-paper">
            {phoneTabletItems.map((member) => (
              <div key={member.id} className="p-3.5 space-y-2.5 bg-paper">
                <div className="flex items-start justify-between gap-2">
                  <MemberIdentity member={member} subtitle="phone" size="sm" />
                  <StatusPill status={member.status} />
                </div>
                
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] pt-1.5 border-t border-hairline/60">
                  <div>
                    <span className="block text-[9px] uppercase text-grid">Plan</span>
                    <span className="text-forest font-medium">{member.plan || 'Monthly'}</span>
                  </div>
                  <div>
                    <span className="block text-[9px] uppercase text-grid">Expires</span>
                    <span className="text-forest whitespace-nowrap">{formatCompactDate(member.expiry_date)}</span>
                  </div>
                  <div>
                    <span className="block text-[9px] uppercase text-grid">Previous Due</span>
                    <span className={member.pending_dues > 0 ? "text-coral font-semibold" : "text-forest/60"}>
                      ₹{member.pending_dues.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                <div className="pt-1 flex justify-end">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => handleOpenRenewal(member)}
                    className="w-full font-mono text-xs uppercase py-2"
                  >
                    Renew
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {/* Phone Load More */}
          <div className="md:hidden">
            <LoadMoreButton
              currentCount={phoneTabletCount}
              totalCount={filteredMembers.length}
              step={10}
              onLoadMore={() => setPhoneTabletCount(prev => prev + 10)}
              itemLabel="renewals"
            />
          </div>

          {/* Desktop & Tablet View (>= md): Full Responsive Table */}
          <div className="hidden md:block">
            <Table columns={columns} data={tier === 'desktop' ? desktopItems : phoneTabletItems} />
            {tier === 'desktop' ? (
              <Pagination
                currentPage={desktopPage}
                totalPages={totalDesktopPages}
                totalItems={filteredMembers.length}
                pageSize={25}
                onPageChange={setDesktopPage}
              />
            ) : (
              <LoadMoreButton
                currentCount={phoneTabletCount}
                totalCount={filteredMembers.length}
                step={15}
                onLoadMore={() => setPhoneTabletCount(prev => prev + 15)}
                itemLabel="renewals"
              />
            )}
          </div>
        </>
      )}

      {/* Existing Shared Renewal Modal */}
      <RenewalModal
        member={renewingMember}
        onClose={() => setRenewingMember(null)}
        onSuccess={handleRenewalSuccess}
        membershipPlans={membershipPlans}
      />
    </div>
  );
};
