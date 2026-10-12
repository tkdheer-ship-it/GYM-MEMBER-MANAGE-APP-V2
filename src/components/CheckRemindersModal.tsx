import React, { useState, useEffect } from 'react';
import { Button } from './Button';
import { MemberIdentity } from './MemberIdentity';
import { ReminderPreviewResponse, ReminderPreviewGroup, ReminderPreviewMember } from '../types';

interface CheckRemindersModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CheckRemindersModal: React.FC<CheckRemindersModalProps> = ({ isOpen, onClose }) => {
  const [data, setData] = useState<ReminderPreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);

  const fetchPreview = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/reminders/expiry/preview', { credentials: 'include' });
      
      const contentType = res.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response from server');
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to fetch reminder evaluation');
      }

      const json: ReminderPreviewResponse = await res.json();
      setData(json);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'An error occurred while evaluating reminders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchPreview();
      setExpandedCategory(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const categories: Array<{
    key: 'sevenDay' | 'threeDay' | 'expired' | 'pendingDues';
    title: string;
    description: string;
    group: ReminderPreviewGroup | undefined;
  }> = [
    {
      key: 'sevenDay',
      title: '7-Day Expiry',
      description: 'Scheduled 7 days prior to membership expiration',
      group: data?.groups?.sevenDay
    },
    {
      key: 'threeDay',
      title: '3-Day Expiry',
      description: 'Scheduled 3 days prior to membership expiration',
      group: data?.groups?.threeDay
    },
    {
      key: 'expired',
      title: 'Expired',
      description: 'Scheduled 1 day after membership expiration',
      group: data?.groups?.expired
    },
    {
      key: 'pendingDues',
      title: 'Pending Dues',
      description: 'Scheduled for active members with outstanding verified balance',
      group: data?.groups?.pendingDues
    }
  ];

  const totalQualifying = categories.reduce((sum, c) => sum + (c.group?.count || 0), 0);

  return (
    <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
      <div 
        className="bg-paper border border-hairline p-5 sm:p-8 max-w-4xl w-full shadow-2xl flex flex-col max-h-[92vh] overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="check-reminders-title"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-hairline pb-4 mb-4 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <h3 id="check-reminders-title" className="font-display text-2xl uppercase text-forest tracking-tight">
                Check Reminders
              </h3>
              <span className="font-mono text-[10px] uppercase px-2 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold">
                Evaluation
              </span>
            </div>
            <p className="font-mono text-xs text-grid mt-1">
              Review qualifying members and dispatch readiness across reminder categories.
            </p>
          </div>
          <button 
            type="button"
            onClick={onClose}
            className="p-1.5 text-grid hover:text-forest transition-colors font-mono text-base border border-hairline hover:border-forest/50 cursor-pointer"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        {/* Content Body - Scrollable */}
        <div className="overflow-y-auto space-y-4 pr-1 flex-1">
          {/* Status summary banner */}
          <div className="p-3 bg-forest/5 border border-forest/20 text-xs font-mono text-forest flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold">ℹ</span>
              <span>
                {loading
                  ? 'Evaluating reminder qualification records...'
                  : `${totalQualifying} total qualifying ${totalQualifying === 1 ? 'member' : 'members'} across all categories.`}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={fetchPreview}
              loading={loading}
              className="!text-[11px] !py-1 !px-2.5"
            >
              Refresh
            </Button>
          </div>

          {loading && !data && (
            <div className="border border-forest/30 bg-forest/5 p-12 text-center font-mono text-xs text-forest animate-pulse">
              Evaluating automation eligibility, consent records, and duplicate prevention across all reminder categories...
            </div>
          )}

          {error && (
            <div className="border border-coral/30 bg-coral/10 p-4 font-mono text-xs text-coral space-y-2">
              <div className="font-bold flex items-center justify-between">
                <span>⚠ Evaluation Failed: {error}</span>
                <Button variant="outline" size="sm" onClick={fetchPreview}>Retry</Button>
              </div>
            </div>
          )}

          {data && (
            <div className="space-y-3">
              {categories.map((cat) => {
                const group = cat.group;
                const count = group?.count ?? 0;
                const isEnabled = group?.configActive ?? false;
                const isExpanded = expandedCategory === cat.key;
                const isPendingDues = cat.key === 'pendingDues';

                return (
                  <div 
                    key={cat.key} 
                    className="border border-hairline bg-paper transition-colors hover:border-forest/30"
                  >
                    {/* Category summary header row */}
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <h4 className="font-display text-base uppercase text-forest">{cat.title}</h4>
                          <span 
                            className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border font-semibold ${
                              isEnabled
                                ? 'border-forest/30 bg-forest/10 text-forest'
                                : 'border-hairline bg-paper text-grid'
                            }`}
                          >
                            {isEnabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-grid">
                          {cat.description}
                          {group?.targetExpiryDateFormatted && !isPendingDues && (
                            <span> • Target: <strong className="text-forest">{group.targetExpiryDateFormatted}</strong></span>
                          )}
                        </p>
                      </div>

                      {/* Right side: Count & View Members toggle */}
                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                        <span className="font-mono text-xs font-semibold px-2.5 py-1 bg-paper border border-hairline text-forest">
                          {count} {count === 1 ? 'Member' : 'Members'}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setExpandedCategory(isExpanded ? null : cat.key)}
                          className="!text-[11px] !py-1 !px-3"
                        >
                          {isExpanded ? 'Hide Members' : 'View Members'}
                        </Button>
                      </div>
                    </div>

                    {/* Expandable Member List */}
                    {isExpanded && (
                      <div className="border-t border-hairline bg-paper/60 p-4 space-y-3 animate-in fade-in duration-150">
                        {count === 0 ? (
                          <div className="py-6 text-center border border-dashed border-hairline bg-paper/30">
                            <p className="font-body text-xs text-grid">
                              No members currently qualify for {cat.title.toLowerCase()}.
                            </p>
                            <p className="font-mono text-[10px] text-grid/70 mt-1 uppercase">
                              {isPendingDues
                                ? 'Fully paid members, cancelled, or suspended members are automatically excluded.'
                                : 'Members already renewed, cancelled, or expiring on other dates are excluded.'}
                            </p>
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left font-mono text-xs border-collapse">
                              <thead>
                                <tr className="border-b border-hairline text-[10px] uppercase text-grid bg-paper">
                                  <th className="py-2 px-3 font-semibold">Member Name</th>
                                  <th className="py-2 px-3 font-semibold">Plan</th>
                                  <th className="py-2 px-3 font-semibold">{isPendingDues ? 'Due Date' : 'Expiry Date'}</th>
                                  <th className="py-2 px-3 font-semibold">Pending Due</th>
                                  <th className="py-2 px-3 font-semibold">Consent Status</th>
                                  <th className="py-2 px-3 font-semibold">Readiness Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-hairline">
                                {group?.members.map((member: ReminderPreviewMember) => {
                                  const isConsentVerified = member.consentStatus === 'Consent Verified';
                                  const isOptedOut = member.consentStatus === 'Opted Out';
                                  const isReady = member.templateReadiness === 'READY';

                                  return (
                                    <tr key={member.id} className="hover:bg-paper/40 transition-colors">
                                      <td className="py-2.5 px-3">
                                        <MemberIdentity
                                          member={{ id: member.id, name: member.name, phone: member.phone }}
                                          size="sm"
                                          showAvatar={false}
                                        />
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <span className="border border-hairline px-1.5 py-0.5 text-[10px] uppercase bg-paper">
                                          {member.plan}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3 text-forest">
                                        {isPendingDues
                                          ? member.dueDateFormatted || 'None recorded'
                                          : member.expiryDateFormatted}
                                      </td>
                                      <td className="py-2.5 px-3">
                                        {Number(member.pendingDues) > 0 ? (
                                          <span className="text-coral font-semibold">
                                            ₹{Number(member.pendingDues).toLocaleString('en-IN')}
                                          </span>
                                        ) : (
                                          <span className="text-grid">—</span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <span 
                                          className={`inline-block px-1.5 py-0.5 text-[10px] border uppercase font-medium ${
                                            isConsentVerified
                                              ? 'border-forest/30 bg-forest/10 text-forest'
                                              : isOptedOut
                                              ? 'border-coral/40 bg-coral/10 text-coral'
                                              : 'border-hairline bg-paper text-grid'
                                          }`}
                                        >
                                          {isConsentVerified ? 'Verified' : isOptedOut ? 'Opted Out' : 'Not Verified'}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <span 
                                          className={`inline-block px-1.5 py-0.5 text-[10px] border uppercase font-medium ${
                                            isReady
                                              ? 'border-forest/30 bg-forest/10 text-forest'
                                              : 'border-amber-500/40 bg-amber-500/10 text-amber-700'
                                          }`}
                                        >
                                          {isReady ? 'Ready' : 'Needs Review'}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="pt-4 border-t border-hairline flex items-center justify-between shrink-0">
          <p className="font-mono text-[10px] text-grid">
            Automatic sending is inactive. This is a read-only evaluation.
          </p>
          <Button variant="default" onClick={onClose} className="!text-xs">
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};
