import React, { useState, useEffect } from 'react';
import { ReminderPreviewResponse, ReminderPreviewGroup, ReminderPreviewMember } from '../types';

interface ReminderPreviewSectionProps {
  lastUpdated?: number;
}

export const ReminderPreviewSection: React.FC<ReminderPreviewSectionProps> = ({ lastUpdated }) => {
  const [data, setData] = useState<ReminderPreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPreview = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/reminders/expiry/preview', { credentials: 'include' });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to fetch reminder preview');
      }
      const json: ReminderPreviewResponse = await res.json();
      setData(json);
    } catch (err: any) {
      setError(err.message || 'An error occurred while loading preview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPreview();
  }, [lastUpdated]);

  const renderGroup = (group: ReminderPreviewGroup, title: string) => {
    const isExpiredGroup = group.type === 'expired';
    const isPendingDuesGroup = group.type === 'pending-dues';

    const timingBadgeText = isPendingDuesGroup
      ? 'Outstanding Dues'
      : isExpiredGroup 
      ? 'Expired Yesterday' 
      : `${group.daysRemaining} Days Out`;

    // Phase A4.4C: Independent saved ReminderConfig styling for all 4 groups
    const configBadgeStyle = group.configActive
      ? 'border-forest/30 bg-forest/5 text-forest'
      : 'border-coral/40 bg-coral/10 text-coral';

    const configBadgeLabel = group.configLabel || (group.configActive ? 'Saved: Enabled' : 'Preference Disabled');

    return (
      <div className="border border-hairline bg-paper p-5 flex flex-col justify-between">
        <div>
          {/* Group Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3 mb-4">
            <div>
              <div className="flex items-center gap-2">
                <h4 className="font-display text-lg uppercase text-forest">{title}</h4>
                <span className="font-mono text-[10px] uppercase px-2 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold">
                  {timingBadgeText}
                </span>
              </div>
              <p className="font-mono text-xs text-grid mt-1">
                {isPendingDuesGroup ? (
                  <>Filter: <strong className="text-forest">Verified Balance &gt; ₹0</strong> (Excludes Fully Paid)</>
                ) : (
                  <>Target Expiry Date: <strong className="text-forest">{group.targetExpiryDateFormatted}</strong> ({group.targetExpiryDate})</>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${configBadgeStyle}`}>
                {configBadgeLabel}
              </span>
              <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-paper border border-hairline text-forest">
                {group.count} {group.count === 1 ? 'Member' : 'Members'} Qualifying
              </span>
            </div>
          </div>

          {/* Meta Template Info Banner */}
          <div className="mb-4 p-3 bg-forest/5 border border-hairline text-xs font-mono space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-grid uppercase text-[10px]">Meta Template:</span>
                <span className="font-bold text-forest">{group.templateName}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-grid uppercase text-[10px]">Language:</span>
                <span className="px-1.5 py-0.2 border border-forest/20 bg-paper text-forest font-bold">
                  {group.language}
                </span>
                <span className="px-1.5 py-0.2 border border-mint/40 bg-mint/10 text-forest text-[10px] font-bold">
                  APPROVED
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-grid pt-1 border-t border-hairline/60">
              <span>Header: <strong className="text-forest">{group.header || 'None'}</strong></span>
              <span>Footer: <strong className="text-forest">{group.footer}</strong></span>
            </div>
          </div>

          {/* Saved preference status notification */}
          {!group.configActive ? (
            <div className="mb-4 p-2.5 bg-coral/5 border border-coral/20 text-xs font-mono text-coral flex items-center gap-2">
              <span>⚠</span>
              <span>Preference Disabled: This reminder setting is currently disabled in your gym configuration. Qualifying members can still be previewed.</span>
            </div>
          ) : (
            <div className="mb-4 p-2.5 bg-forest/5 border border-forest/20 text-xs font-mono text-forest flex items-center gap-2">
              <span>ℹ</span>
              <span>Saved Preference: Enabled. Saved preference only. Automatic WhatsApp sending is not active.</span>
            </div>
          )}

          {/* Members List */}
          {group.members.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-hairline bg-paper/30">
              <p className="font-body text-sm text-grid">
                {isPendingDuesGroup ? 'No members with outstanding dues.' : `No members qualifying for ${group.targetExpiryDateFormatted}.`}
              </p>
              <p className="font-mono text-[10px] text-grid/70 mt-1 uppercase">
                {isPendingDuesGroup 
                  ? 'Fully paid members, cancelled, or suspended members are automatically excluded.'
                  : 'Members already renewed, cancelled, suspended, or expiring on other dates are excluded.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {group.members.map((member: ReminderPreviewMember) => (
                <div key={member.id} className="border border-hairline bg-paper/60 p-4 space-y-3">
                  {/* Member metadata row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-forest text-sm">{member.name}</span>
                        <span className="font-mono text-[10px] border border-hairline px-1.5 py-0.5 uppercase bg-paper text-forest">
                          {member.plan} Plan
                        </span>
                      </div>
                      {isPendingDuesGroup ? (
                        <div className="font-mono text-xs text-grid mt-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-3">
                            <span>Fee: <strong className="text-forest">₹{member.totalFee}</strong></span>
                            <span>Paid: <strong className="text-forest">₹{member.amountPaid}</strong></span>
                            <span>Pending: <strong className="text-coral">₹{member.pendingDues}</strong></span>
                          </div>
                          <div className="text-[11px]">
                            Due Date: <span className="text-forest font-medium">{member.dueDateFormatted || 'None recorded'}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="font-mono text-xs text-grid mt-0.5">
                          {isExpiredGroup ? 'Expired:' : 'Expires:'} <span className="text-forest font-medium">{member.expiryDateFormatted}</span> ({member.expiryDate})
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Template Data Readiness Badge */}
                      {member.templateReadiness && (
                        <span 
                          className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                            member.templateReadiness === 'READY'
                              ? 'border-hairline bg-paper text-grid'
                              : 'border-coral/40 bg-coral/5 text-coral'
                          }`}
                        >
                          Template: {member.templateReadiness}
                        </span>
                      )}

                      {/* Missing data / Needs review badge */}
                      {member.missingData && member.missingData.length > 0 && member.templateReadiness === 'NOT READY FOR SENDING' && (
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 border border-coral/40 bg-coral/10 text-coral font-semibold">
                          {member.missingData.join(', ')}
                        </span>
                      )}

                      {/* WhatsApp Consent Status Pill */}
                      <span 
                        className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                          member.consentStatus === 'Consent Verified'
                            ? 'border-forest/60 bg-forest/10 text-forest'
                            : member.consentStatus === 'Opted Out'
                            ? 'border-coral/60 text-coral bg-coral/5'
                            : 'border-gold/60 text-gold bg-gold/5'
                        }`}
                        title={member.consentPhone ? `WhatsApp: ${member.consentPhone} (${member.consentSource || 'N/A'})` : undefined}
                      >
                        {member.consentStatus}
                      </span>

                      {/* Overall Send Readiness / Eligibility Badge */}
                      {member.sendReadiness && (
                        <span 
                          className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                            member.sendReadiness === 'READY'
                              ? 'border-mint/50 bg-mint/10 text-forest'
                              : member.sendReadiness === 'NOT ELIGIBLE FOR SENDING'
                              ? 'border-amber-600/50 bg-amber-500/10 text-amber-700'
                              : 'border-coral/50 bg-coral/10 text-coral'
                          }`}
                        >
                          {member.sendReadiness}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Personalized Message Preview */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-grid">
                      <span>Personalized Message Preview ({member.language}):</span>
                      <span className="text-[10px] opacity-70">Read-Only Preview</span>
                    </div>
                    
                    {/* Simulated WhatsApp Bubble */}
                    <div className="p-3.5 bg-forest/5 border border-forest/20 rounded-none space-y-2">
                      {member.header && member.header !== 'None' && (
                        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-forest border-b border-hairline/60 pb-1">
                          {member.header}
                        </div>
                      )}
                      <div className="font-body text-xs text-forest leading-relaxed whitespace-pre-line">
                        {member.previewText}
                      </div>
                      <div className="font-mono text-[10px] text-grid pt-1 border-t border-hairline/60">
                        {member.footer}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="border border-hairline p-6 bg-paper space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-hairline pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-display text-xl uppercase text-forest">Membership Reminder Preview</h3>
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold">
              Read-Only
            </span>
          </div>
          <p className="font-mono text-xs text-grid mt-1">
            Tenant-isolated preview using verified Meta templates (7-Day: <code className="text-forest">gym_expiry_7_day_reminder</code>, 3-Day: <code className="text-forest">gym_expiry_3_day_reminder</code>, Expired: <code className="text-forest">gym_membership_expired_reminder</code>, Dues: <code className="text-forest">gym_pending_dues_reminder</code>) based on calendar dates and active balances in{' '}
            <strong className="text-forest">{data?.timezone || 'Asia/Kolkata'}</strong> (Today: {data?.today || '...'}). No messages are dispatched.
          </p>
        </div>
        <button
          onClick={fetchPreview}
          disabled={loading}
          className="font-mono text-xs uppercase px-3 py-1.5 border border-hairline hover:bg-forest/5 transition-colors self-start sm:self-auto"
        >
          {loading ? 'Refreshing...' : 'Refresh Preview'}
        </button>
      </div>

      {loading && !data ? (
        <div className="py-8 text-center text-xs font-mono text-grid">Loading preview candidates...</div>
      ) : error ? (
        <div className="py-8 text-center text-xs font-mono text-coral">{error}</div>
      ) : data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {renderGroup(data.groups.sevenDay, '7-Day Expiry Reminders')}
            {renderGroup(data.groups.threeDay, '3-Day Expiry Reminders')}
            {renderGroup(data.groups.expired, 'Expired Yesterday')}
            {renderGroup(data.groups.pendingDues, 'Pending Dues Reminders')}
          </div>

          <div className="p-3 bg-forest/5 border border-hairline text-xs font-mono text-grid flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-forest">Read-Only Safety Guarantee:</span> No WhatsApp messages or internal message records are created. Members already renewed, cancelled, or suspended are automatically excluded. Fully paid members are excluded from pending dues.
            </div>
            <div className="text-[10px] text-grid/80">
              Consent Status: Consent Not Verified (strictly enforced)
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
