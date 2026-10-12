import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../store';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { StatusPill } from '../components/StatusPill';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { formatDisplayDate, getLocalTodayString } from '../utils/dateUtils';

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const { members, sendMessage, refreshMembers } = useAppStore();

  useEffect(() => {
    refreshMembers();
  }, []);

  const activeMembers = members.filter(m => m.status === 'Active').length;
  const pendingDues = members.reduce((sum, m) => sum + (m.pending_dues || 0), 0);
  const expiringSoon = members.filter(m => m.status === 'Expiring Soon').length;

  const actionRequired = members.filter(m => m.status === 'Expiring Soon' || m.status === 'Expired' || m.pending_dues > 0);
  const displayedActionRequired = actionRequired.slice(0, 15);

  const handleRemind = async (member: (typeof members)[0]) => {
    let reminderType: string = 'Expiry Reminder';
    if (member.status === 'Expired') {
      reminderType = 'Membership Expired';
    } else if (member.pending_dues > 0) {
      reminderType = 'Pending Dues';
    } else if (member.status === 'Expiring Soon') {
      reminderType = 'Expiry Reminder';
    }

    try {
      const res = await sendMessage({
        member_id: member.id,
        type: reminderType,
      });
      if (res && res.duplicatePrevented) {
        alert(res.message || 'Reminder already recorded for this member within the last 24 hours.');
      } else {
        alert('Reminder recorded.');
      }
    } catch (err: any) {
      alert(err.message || 'Failed to record reminder');
    }
  };

  const formattedDate = formatDisplayDate(getLocalTodayString());

  return (
    <div className="max-w-6xl mx-auto space-y-6 sm:space-y-8 animate-in fade-in duration-300">
      {/* Overview Content */}
      <div className="space-y-6 sm:space-y-8">
        {/* Header & Welcome Area */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4">
          <div>
            <h1 className="font-display text-[28px] sm:text-3xl md:text-4xl lg:text-5xl tracking-tight leading-none text-forest uppercase">
              Overview
            </h1>
          </div>
          <div className="text-left sm:text-right shrink-0">
            <div className="font-mono text-[10px] sm:text-xs uppercase tracking-wider text-grid">
              Welcome back, Admin
            </div>
            <div className="font-mono text-[10px] text-grid/70 mt-0.5">
              {formattedDate}
            </div>
          </div>
        </div>

        {/* KPI Cards Grid - 1 card per row on mobile, 3 cols on tablet/desktop */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4 lg:gap-6">
          <StatCard title="Active Members" value={activeMembers} />
          <StatCard
            title="Pending Dues"
            value={`₹${pendingDues.toLocaleString('en-IN')}`}
            highlight={pendingDues > 0}
          />
          <StatCard title="Expiring Soon" value={expiringSoon} />
        </div>
      </div>

      {/* Action Required Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between mb-3.5 sm:mb-4">
          <h2 className="font-display text-lg sm:text-xl tracking-tight text-forest uppercase">
            Action Required
          </h2>
          {actionRequired.length > 0 && (
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 bg-paper border border-hairline text-grid">
              {actionRequired.length} {actionRequired.length === 1 ? 'Member' : 'Members'}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {displayedActionRequired.map(member => (
            <div 
              key={member.id} 
              className="border border-hairline p-3.5 sm:p-4 bg-paper hover:border-grid/40 transition-colors min-w-0 flex flex-col justify-between"
            >
              {/* Top row: Photo + Name + Phone (Tappable Member Identity) */}
              <div className="min-w-0">
                <MemberIdentity member={member} size="lg" className="w-full" />
              </div>

              {/* Bottom row: Status & Due pill on left, Remind button on right */}
              <div className="flex items-center justify-between pt-3 mt-3 border-t border-hairline gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <StatusPill status={member.status} />
                  {member.pending_dues > 0 && (
                    <span className="font-mono text-[10px] text-coral font-semibold tracking-tight whitespace-nowrap">
                      Due ₹{member.pending_dues.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemind(member);
                  }}
                  className="min-h-[40px] px-3.5 py-1.5 font-mono text-xs uppercase tracking-wider text-forest border border-forest/40 hover:bg-forest hover:text-paper transition-colors shrink-0 font-medium active:scale-95 cursor-pointer"
                >
                  Remind
                </button>
              </div>
            </div>
          ))}
          {actionRequired.length === 0 && (
            <div className="col-span-full py-10 text-center border border-hairline font-body text-grid text-sm">
              All caught up. No actions required.
            </div>
          )}
        </div>

        {/* If more than 15: 15 MEMBERS SHOWN [ VIEW ALL 23 ] */}
        {actionRequired.length > 15 && (
          <div className="p-3.5 sm:p-4 border border-hairline bg-paper flex flex-col sm:flex-row items-center justify-between gap-3">
            <span className="font-mono text-xs uppercase tracking-wider text-grid font-semibold">
              15 MEMBERS SHOWN
            </span>
            <button
              type="button"
              onClick={() => navigate('/members?filter=action-required')}
              className="min-h-[40px] px-5 py-2 font-mono text-xs uppercase tracking-wider text-paper bg-forest hover:bg-forest/90 border border-forest font-semibold transition-colors cursor-pointer active:scale-95"
            >
              VIEW ALL {actionRequired.length}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
