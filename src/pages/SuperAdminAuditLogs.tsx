import React, { useEffect, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface AuditLog {
  id: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  gymId: string | null;
  metadata: Record<string, any> | null;
  createdAt: string;
}

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const ACTION_LABELS: Record<string, string> = {
  'GYM_ACTIVATED': 'Gym Activated',
  'GYM_DEACTIVATED': 'Gym Deactivated',
  'GYM_ADMIN_CREATED': 'Admin Created',
  'GYM_ADMIN_ACTIVATED': 'Admin Activated',
  'GYM_ADMIN_DEACTIVATED': 'Admin Deactivated',
  'OVERDUE_REMINDERS_RECORDED': 'Overdue Reminders Recorded'
};

export const SuperAdminAuditLogs: React.FC = () => {
  const navigate = useNavigate();

  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [targetTypeFilter, setTargetTypeFilter] = useState<string>('all');

  useEffect(() => {
    const t = setTimeout(() => {
      if (debouncedSearch !== searchInput.trim()) {
        setDebouncedSearch(searchInput.trim());
        setPage(1);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput, debouncedSearch]);

  const handleActionFilterChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setActionFilter(e.target.value);
    setPage(1);
  };

  const handleTargetTypeFilterChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setTargetTypeFilter(e.target.value);
    setPage(1);
  };

  useEffect(() => {
    let isMounted = true;
    const fetchLogs = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          page: page.toString(),
          pageSize: '20'
        });

        if (debouncedSearch) params.append('search', debouncedSearch);
        if (actionFilter !== 'all') params.append('action', actionFilter);
        if (targetTypeFilter !== 'all') params.append('targetType', targetTypeFilter);

        const res = await fetch(`/api/super-admin/audit-logs?${params.toString()}`, {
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
             setError(data.error || 'Failed to load audit logs');
             setLoading(false);
           }
           return;
        }

        if (isMounted) {
          if (data.auditLogs.length === 0 && page > 1) {
             setPage(prev => Math.max(1, prev - 1));
          } else {
             setLogs(data.auditLogs);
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

    fetchLogs();
    return () => { isMounted = false; };
  }, [page, debouncedSearch, actionFilter, targetTypeFilter]);

  const renderMetadata = (metadata: Record<string, any> | null) => {
    if (!metadata) return null;
    return (
      <div className="text-[10px] space-y-1 mt-1">
        {metadata.gymName && (
          <div className="flex justify-between gap-4">
            <span className="text-grid">Gym:</span>
            <span className="text-forest text-right">{metadata.gymName}</span>
          </div>
        )}
        {metadata.adminName && (
          <div className="flex justify-between gap-4">
            <span className="text-grid">Admin:</span>
            <span className="text-forest text-right">{metadata.adminName}</span>
          </div>
        )}
        {metadata.previousStatus && metadata.newStatus && (
          <div className="flex justify-between gap-4">
            <span className="text-grid">Status:</span>
            <span className="text-forest text-right">{metadata.previousStatus} → {metadata.newStatus}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen w-full bg-paper text-forest p-8 lg:p-12 font-body flex flex-col">
      <div className="mb-8">
        <button 
          onClick={() => navigate('/super-admin')}
          className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-grid hover:text-forest transition-colors mb-6"
        >
          <ArrowLeft size={16} />
          Back to Gyms
        </button>
        <h1 className="font-display font-bold text-3xl tracking-tight uppercase mb-2">Audit Logs</h1>
        <p className="font-mono text-sm text-grid">System Activity Ledger</p>
      </div>

      <div className="flex flex-col md:flex-row md:items-center gap-4 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-grid" />
          <input
            type="text"
            placeholder="Search logs..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full bg-transparent border border-hairline pl-10 pr-4 py-2.5 font-mono text-xs focus:outline-none focus:border-forest text-forest placeholder:text-grid"
          />
        </div>
        
        <select
          value={actionFilter}
          onChange={handleActionFilterChange}
          className="bg-transparent border border-hairline px-4 py-2.5 font-mono text-xs focus:outline-none focus:border-forest text-forest"
        >
          <option value="all">All Actions</option>
          <option value="GYM_ACTIVATED">Gym Activated</option>
          <option value="GYM_DEACTIVATED">Gym Deactivated</option>
          <option value="GYM_ADMIN_CREATED">Admin Created</option>
          <option value="GYM_ADMIN_ACTIVATED">Admin Activated</option>
          <option value="GYM_ADMIN_DEACTIVATED">Admin Deactivated</option>
          <option value="OVERDUE_REMINDERS_RECORDED">Overdue Reminders Recorded</option>
        </select>

        <select
          value={targetTypeFilter}
          onChange={handleTargetTypeFilterChange}
          className="bg-transparent border border-hairline px-4 py-2.5 font-mono text-xs focus:outline-none focus:border-forest text-forest"
        >
          <option value="all">All Targets</option>
          <option value="Gym">Gym</option>
          <option value="User">User</option>
        </select>
      </div>

      {error ? (
        <div className="flex-1 flex flex-col items-center justify-center">
          <p className="font-mono text-sm uppercase text-coral mb-4">{error}</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 border border-forest text-forest font-mono text-xs uppercase hover:bg-forest hover:text-paper transition-colors">
            Retry
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-[400px] border border-hairline bg-transparent relative overflow-hidden">
          {loading && logs.length === 0 ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-paper/50 backdrop-blur-[1px]">
              <p className="font-mono text-xs uppercase tracking-widest text-forest bg-paper px-4 py-2 border border-hairline">Loading logs...</p>
            </div>
          ) : logs.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-12 text-center">
              <p className="font-mono text-sm uppercase text-grid">
                {debouncedSearch || actionFilter !== 'all' || targetTypeFilter !== 'all' 
                  ? "No audit logs match the selected filters."
                  : "No audit activity yet."}
              </p>
            </div>
          ) : (
            <>
              {loading && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-paper/50 backdrop-blur-[1px]">
                  <p className="font-mono text-xs uppercase tracking-widest text-forest bg-paper px-4 py-2 border border-hairline">Updating...</p>
                </div>
              )}
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-hairline bg-forest/5 font-mono text-[10px] uppercase tracking-widest text-grid">
                      <th className="p-4 font-normal whitespace-nowrap min-w-[140px]">Date / Time</th>
                      <th className="p-4 font-normal whitespace-nowrap">Action</th>
                      <th className="p-4 font-normal whitespace-nowrap">Actor</th>
                      <th className="p-4 font-normal whitespace-nowrap">Target Type</th>
                      <th className="p-4 font-normal whitespace-nowrap min-w-[200px]">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {logs.map(log => (
                      <tr key={log.id} className="hover:bg-forest/5 transition-colors align-top">
                        <td className="p-4 font-mono text-[10px] text-grid whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString('en-IN', {
                            year: 'numeric', month: 'short', day: 'numeric',
                            hour: '2-digit', minute: '2-digit', second: '2-digit'
                          })}
                        </td>
                        <td className="p-4 whitespace-nowrap">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-forest bg-forest/10 px-2 py-0.5">
                            {ACTION_LABELS[log.action] || log.action}
                          </span>
                        </td>
                        <td className="p-4 font-mono text-[10px] text-grid whitespace-nowrap">
                          <div>{log.actorRole}</div>
                          <div className="opacity-50 mt-1">{log.actorUserId}</div>
                        </td>
                        <td className="p-4 font-mono text-[10px] text-grid whitespace-nowrap">
                          {log.targetType}
                          <div className="opacity-50 mt-1">{log.targetId}</div>
                        </td>
                        <td className="p-4 font-mono">
                          {renderMetadata(log.metadata)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Pagination Controls */}
      {pagination && logs.length > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between font-mono text-xs text-grid mt-6 gap-4">
          <div>
            Showing {(pagination.page - 1) * pagination.pageSize + 1}–{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}
          </div>
          <div className="flex items-center gap-4">
            <span className="uppercase tracking-widest hidden sm:inline">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button 
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={pagination.page <= 1}
                className="px-3 py-1.5 border border-hairline uppercase tracking-widest hover:border-forest hover:text-forest disabled:opacity-50 disabled:hover:border-hairline disabled:hover:text-grid transition-colors"
              >
                Prev
              </button>
              <button 
                onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
                disabled={pagination.page >= pagination.totalPages}
                className="px-3 py-1.5 border border-hairline uppercase tracking-widest hover:border-forest hover:text-forest disabled:opacity-50 disabled:hover:border-hairline disabled:hover:text-grid transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
