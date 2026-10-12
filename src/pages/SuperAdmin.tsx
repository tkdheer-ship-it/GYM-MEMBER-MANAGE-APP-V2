import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { LogOut, X, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface GymInfo {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  _count: {
    users: number;
    members: number;
    payments: number;
    messages: number;
  };
}

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface AnalyticsData {
  gyms: {
    total: number;
    active: number;
    inactive: number;
  };
  members: {
    total: number;
  };
  payments: {
    completedCount: number;
    totalCollectedAmount: number;
  };
  monthlyRevenue?: {
    month: string;
    label: string;
    amount: number;
    completedPayments: number;
  }[];
}

const formatCurrency = (amount: number) => {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(amount);
};

export const SuperAdmin: React.FC = () => {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  
  const [gyms, setGyms] = useState<GymInfo[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalAction, setModalAction] = useState<'active' | 'inactive'>('active');
  const [selectedGym, setSelectedGym] = useState<GymInfo | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (debouncedSearch !== searchInput.trim()) {
        setDebouncedSearch(searchInput.trim());
        setPage(1);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput, debouncedSearch]);

  const handleFilterChange = (newStatus: 'all' | 'active' | 'inactive') => {
    if (statusFilter !== newStatus) {
      setStatusFilter(newStatus);
      setPage(1);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const fetchAnalytics = async () => {
      setAnalyticsLoading(true);
      try {
        const res = await fetch('/api/super-admin/analytics', {
          credentials: 'include'
        });

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('text/html')) {
          if (isMounted) {
            setAnalyticsError('Server returned HTML. Please try again.');
            setAnalyticsLoading(false);
          }
          return;
        }

        if (res.status === 401) {
          if (isMounted) {
            setAnalyticsError('Unauthorized: Please log in.');
            setAnalyticsLoading(false);
          }
          return;
        }

        if (res.status === 403) {
          if (isMounted) {
            setAnalyticsError('Forbidden: Super Admin access required.');
            setAnalyticsLoading(false);
          }
          return;
        }

        const data = await res.json();
        if (!res.ok) {
          if (isMounted) {
            setAnalyticsError(data.error || 'Failed to load analytics');
            setAnalyticsLoading(false);
          }
          return;
        }

        if (isMounted) {
          setAnalytics(data);
          setAnalyticsError(null);
          setAnalyticsLoading(false);
        }
      } catch (err) {
        if (isMounted) {
          setAnalyticsError('Network error while loading analytics.');
          setAnalyticsLoading(false);
        }
      }
    };

    fetchAnalytics();
    return () => { isMounted = false; };
  }, [refreshTrigger]);

  useEffect(() => {
    let isMounted = true;
    const fetchGyms = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          page: page.toString(),
          pageSize: '20'
        });
        if (debouncedSearch) params.append('search', debouncedSearch);
        if (statusFilter !== 'all') params.append('status', statusFilter);

        const res = await fetch(`/api/super-admin/gyms?${params.toString()}`, {
          credentials: 'include'
        });

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('text/html')) {
           if (isMounted) {
             setError('Server returned HTML. Please try again.');
             setLoading(false);
           }
           return;
        }

        const data = await res.json();
        if (!res.ok) {
           if (isMounted) {
             setError(data.error || 'Failed to load gyms');
             setLoading(false);
           }
           return;
        }

        if (isMounted) {
          if (data.gyms.length === 0 && page > 1) {
             setPage(prev => Math.max(1, prev - 1));
          } else {
             setGyms(data.gyms);
             setPagination(data.pagination);
             setError(null);
             setLoading(false);
          }
        }
      } catch (err) {
        if (isMounted) {
          setError('Network error while loading data.');
          setLoading(false);
        }
      }
    };

    fetchGyms();
    return () => { isMounted = false; };
  }, [page, debouncedSearch, statusFilter, refreshTrigger]);

  const handleStatusChange = async () => {
    if (!selectedGym || isSubmitting) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/super-admin/gyms/${selectedGym.id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({ status: modalAction })
      });
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
         setActionError('Server returned HTML. Please try again.');
         setIsSubmitting(false);
         return;
      }
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || 'Failed to update status');
        setIsSubmitting(false);
        return;
      }
      setRefreshTrigger(prev => prev + 1);
      setIsModalOpen(false);
    } catch (err) {
      setActionError('Network error while updating status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      setUser(null);
      navigate('/login');
    } catch (err) {
      console.error('Logout failed', err);
    }
  };

  return (
    <div className="min-h-screen w-full bg-paper text-forest p-8 lg:p-12 font-body flex flex-col">
      <div className="flex items-center justify-between mb-12">
        <div>
          <h1 className="font-display font-bold text-3xl tracking-tight uppercase mb-2">Super Admin</h1>
          <p className="font-mono text-sm text-grid">Global System Management</p>
        </div>
        <div className="flex items-center gap-6">
          <button 
            onClick={() => navigate('/super-admin/audit-logs')}
            className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-forest hover:text-grid transition-colors"
          >
            Audit Logs
          </button>
          <button 
            onClick={handleLogout}
            className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-grid hover:text-coral transition-colors"
          >
            <LogOut size={16} />
            Logout
          </button>
        </div>
      </div>

      {/* KPI Analytics Cards */}
      <div className="mb-12">
        {analyticsError ? (
          <div className="p-4 border border-coral/30 bg-coral/5 flex items-center justify-between">
            <p className="font-mono text-xs uppercase text-coral">{analyticsError}</p>
            <button 
              onClick={() => setRefreshTrigger(prev => prev + 1)}
              className="font-mono text-[10px] uppercase text-forest hover:underline"
            >
              Retry
            </button>
          </div>
        ) : analytics ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Total Gyms</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold">{analytics.gyms.total}</span>
              </div>
            </div>
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Active Gyms</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold text-forest">{analytics.gyms.active}</span>
              </div>
            </div>
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Inactive Gyms</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold text-coral">{analytics.gyms.inactive}</span>
              </div>
            </div>
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Total Members</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold">{analytics.members.total}</span>
              </div>
            </div>
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Total Collected</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold">{formatCurrency(analytics.payments.totalCollectedAmount)}</span>
              </div>
            </div>
            <div className="p-5 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-wider text-grid mb-2">Completed Payments</p>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold">{analytics.payments.completedCount}</span>
              </div>
            </div>
          </div>
        ) : analyticsLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="p-5 border border-hairline bg-transparent animate-pulse">
                <div className="h-3 w-16 bg-forest/10 mb-3" />
                <div className="h-8 w-12 bg-forest/10" />
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Monthly Revenue Section */}
      <div className="mb-12 p-6 border border-hairline bg-transparent">
        <div className="mb-6">
          <h3 className="font-display text-xl uppercase tracking-tight">Monthly Revenue</h3>
          <p className="font-mono text-xs text-grid mt-1">Completed payment collections — last 6 months</p>
        </div>

        {analyticsLoading ? (
          <div className="h-64 flex items-center justify-center font-mono text-xs uppercase tracking-widest text-grid animate-pulse border border-dashed border-hairline">
            Loading revenue trend...
          </div>
        ) : analyticsError ? (
          <div className="p-4 border border-coral/30 bg-coral/5 font-mono text-xs uppercase text-coral">
            {analyticsError}
          </div>
        ) : !analytics?.monthlyRevenue || analytics.monthlyRevenue.length === 0 ? (
          <div className="p-6 text-center font-mono text-xs uppercase text-grid border border-dashed border-hairline">
            No revenue trend available.
          </div>
        ) : (
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[600px]">
              {(() => {
                const maxAmount = Math.max(...analytics.monthlyRevenue.map(m => m.amount), 0);
                return (
                  <div className="grid grid-cols-6 gap-4 items-end pt-8">
                    {analytics.monthlyRevenue.map((item) => {
                      const heightPercent = maxAmount > 0 ? (item.amount / maxAmount) * 100 : 0;
                      const barHeight = item.amount > 0 ? Math.max(heightPercent, 4) : 0;
                      return (
                        <div 
                          key={item.month} 
                          className="flex flex-col items-center group relative"
                          title={`${item.label}: ${formatCurrency(item.amount)} (${item.completedPayments} ${item.completedPayments === 1 ? 'payment' : 'payments'})`}
                        >
                          {/* Amount above bar */}
                          <div className="font-mono text-xs font-semibold text-forest mb-3 text-center whitespace-nowrap">
                            {formatCurrency(item.amount)}
                          </div>

                          {/* Bar track container */}
                          <div className="w-full h-44 flex items-end justify-center bg-forest/[0.03] border-b border-hairline px-2 pb-0">
                            <div 
                              className={`w-full max-w-[48px] transition-all duration-300 ${
                                item.amount > 0 ? 'bg-forest group-hover:bg-forest/80' : 'h-0'
                              }`}
                              style={{ height: `${barHeight}%` }}
                            />
                          </div>

                          {/* Details below bar */}
                          <div className="mt-3 text-center">
                            <p className="font-mono text-xs font-semibold text-forest uppercase tracking-wider">{item.label}</p>
                            <p className="font-mono text-[11px] text-grid mt-0.5">
                              {item.completedPayments} {item.completedPayments === 1 ? 'payment' : 'payments'}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {loading && !gyms.length ? (
        <div className="flex-1 flex items-center justify-center font-mono text-xs uppercase tracking-widest text-grid min-h-[200px]">
          Loading gyms...
        </div>
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center min-h-[200px]">
          <p className="font-mono text-sm uppercase text-coral mb-4">{error}</p>
          <button onClick={() => setRefreshTrigger(prev => prev + 1)} className="px-4 py-2 border border-forest text-forest font-mono text-xs uppercase hover:bg-forest hover:text-paper transition-colors">
            Retry
          </button>
        </div>
      ) : (
        <>

          <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4">
            <h3 className="font-display text-xl uppercase tracking-tight">Registered Gyms</h3>
            
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-4">
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
                <input
                  type="text"
                  placeholder="Search name or slug..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="w-full md:w-64 bg-transparent border border-hairline pl-10 pr-4 py-2 font-mono text-xs focus:outline-none focus:border-forest text-forest placeholder:text-grid"
                />
              </div>
              
              <div className="flex bg-forest/5 p-1">
                {(['all', 'active', 'inactive'] as const).map((status) => (
                  <button
                    key={status}
                    onClick={() => handleFilterChange(status)}
                    className={`px-4 py-1.5 font-mono text-[10px] uppercase tracking-widest transition-colors ${
                      statusFilter === status 
                        ? 'bg-paper text-forest shadow-sm' 
                        : 'text-grid hover:text-forest'
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {gyms.length === 0 ? (
            <div className="border border-hairline p-12 text-center">
              <p className="font-mono text-sm uppercase text-grid mb-2">
                {debouncedSearch || statusFilter !== 'all' 
                  ? "No gyms match your search or filter."
                  : "No gyms registered yet."}
              </p>
            </div>
          ) : (
            <div className="border border-hairline overflow-x-auto mb-4 relative">
              {loading && (
                <div className="absolute inset-0 bg-paper/50 backdrop-blur-[1px] flex items-center justify-center z-10">
                   <p className="font-mono text-xs uppercase tracking-widest text-forest bg-paper px-4 py-2 border border-hairline">Updating...</p>
                </div>
              )}
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline bg-forest/5 font-mono text-[10px] uppercase tracking-widest text-grid">
                    <th className="p-4 font-normal whitespace-nowrap">Gym Name</th>
                    <th className="p-4 font-normal whitespace-nowrap">Slug</th>
                    <th className="p-4 font-normal whitespace-nowrap">Status</th>
                    <th className="p-4 font-normal whitespace-nowrap">Created</th>
                    <th className="p-4 font-normal text-right whitespace-nowrap">Users</th>
                    <th className="p-4 font-normal text-right whitespace-nowrap">Members</th>
                    <th className="p-4 font-normal text-right whitespace-nowrap">Payments</th>
                    <th className="p-4 font-normal text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {gyms.map(gym => (
                    <tr key={gym.id} className="hover:bg-forest/5 transition-colors">
                      <td className="p-4 font-medium whitespace-nowrap">{gym.name}</td>
                      <td className="p-4 font-mono text-xs text-grid whitespace-nowrap">{gym.slug}</td>
                      <td className="p-4 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-none font-mono text-[10px] uppercase tracking-wider ${
                          gym.status === 'active' ? 'bg-forest/10 text-forest' : 'bg-coral/10 text-coral'
                        }`}>
                          {gym.status}
                        </span>
                      </td>
                      <td className="p-4 font-mono text-xs text-grid whitespace-nowrap">
                        {new Date(gym.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })}
                      </td>
                      <td className="p-4 font-mono text-xs text-right whitespace-nowrap">{gym._count.users}</td>
                      <td className="p-4 font-mono text-xs text-right whitespace-nowrap">{gym._count.members}</td>
                      <td className="p-4 font-mono text-xs text-right whitespace-nowrap">{gym._count.payments}</td>
                      <td className="p-4 text-right space-x-4 whitespace-nowrap">
                        <button 
                          onClick={() => {
                            setSelectedGym(gym);
                            setModalAction(gym.status === 'active' ? 'inactive' : 'active');
                            setIsModalOpen(true);
                            setActionError(null);
                          }}
                          className={`font-mono text-[10px] uppercase tracking-widest hover:underline ${
                            gym.status === 'active' ? 'text-coral' : 'text-forest'
                          }`}
                        >
                          {gym.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                        <button 
                          onClick={() => navigate(`/super-admin/gyms/${gym.id}`)}
                          className="font-mono text-[10px] uppercase tracking-widest text-forest hover:underline"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Controls */}
          {pagination && gyms.length > 0 && (
            <div className="flex items-center justify-between font-mono text-xs text-grid">
              <div>
                Showing {(pagination.page - 1) * pagination.pageSize + 1}–{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}
              </div>
              <div className="flex items-center gap-4">
                <span className="uppercase tracking-widest">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={pagination.page <= 1}
                    className="px-3 py-1 border border-hairline uppercase tracking-widest hover:border-forest hover:text-forest disabled:opacity-50 disabled:hover:border-hairline disabled:hover:text-grid transition-colors"
                  >
                    Prev
                  </button>
                  <button 
                    onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
                    disabled={pagination.page >= pagination.totalPages}
                    className="px-3 py-1 border border-hairline uppercase tracking-widest hover:border-forest hover:text-forest disabled:opacity-50 disabled:hover:border-hairline disabled:hover:text-grid transition-colors"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {isModalOpen && selectedGym && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-paper border border-forest p-8 shadow-2xl relative text-left">
            <button 
              onClick={() => !isSubmitting && setIsModalOpen(false)}
              className="absolute top-4 right-4 text-grid hover:text-forest transition-colors"
              disabled={isSubmitting}
            >
              <X size={20} />
            </button>
            <h2 className="font-display text-2xl uppercase tracking-tight mb-4">
              {modalAction === 'inactive' ? `Deactivate "${selectedGym.name}"?` : `Activate "${selectedGym.name}"?`}
            </h2>
            <div className="font-mono text-sm text-grid mb-8 space-y-2">
              {modalAction === 'inactive' ? (
                <>
                  <p>• Gym admins will lose access</p>
                  <p>• Existing sessions will be blocked</p>
                  <p>• No Gym data will be deleted</p>
                </>
              ) : (
                <p>• Gym admins will regain access.</p>
              )}
            </div>
            {actionError && (
              <p className="font-mono text-xs uppercase text-coral mb-6 p-3 border border-coral bg-coral/5">
                {actionError}
              </p>
            )}
            <div className="flex gap-4">
              <button 
                onClick={() => setIsModalOpen(false)}
                disabled={isSubmitting}
                className="flex-1 py-3 border border-hairline font-mono text-xs uppercase tracking-widest text-grid hover:border-forest transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button 
                onClick={handleStatusChange}
                disabled={isSubmitting}
                className={`flex-1 py-3 font-mono text-xs uppercase tracking-widest text-paper transition-colors disabled:opacity-50 ${
                  modalAction === 'inactive' ? 'bg-coral hover:bg-coral/90' : 'bg-forest hover:bg-forest/90'
                }`}
              >
                {isSubmitting ? 'Updating...' : modalAction === 'inactive' ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
