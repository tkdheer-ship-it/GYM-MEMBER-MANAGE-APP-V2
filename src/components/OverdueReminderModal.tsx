import React, { useState, useEffect } from 'react';
import { Button } from './Button';
import { formatHumanDate } from '../utils/dateUtils';

export interface OverduePreviewMember {
  id: string;
  name: string;
  phone: string;
  pendingDues: number;
  dueDate: string | null;
  canRemind: boolean;
  reason: string | null;
}

export interface OverduePreviewData {
  configActive: boolean;
  overdueMemberCount: number;
  overdueAmount: number;
  eligibleToRemindCount: number;
  recentlyRemindedCount: number;
  templateText: string;
  members: OverduePreviewMember[];
}

interface OverdueReminderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const OverdueReminderModal: React.FC<OverdueReminderModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<OverduePreviewData | null>(null);

  const [showConfirm, setShowConfirm] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const fetchPreview = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/reminders/overdue/preview', {
        method: 'GET',
        credentials: 'include'
      });

      if (!res.ok) {
        throw new Error('Failed to load overdue preview');
      }

      const data: OverduePreviewData = await res.json();
      setPreviewData(data);
    } catch (err: any) {
      console.error('Error fetching overdue preview:', err);
      setError('Unable to load overdue reminder preview. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setStatusMessage(null);
      setShowConfirm(false);
      fetchPreview();
    }
  }, [isOpen]);

  const handleRecord = async () => {
    if (isSubmitting) return;

    try {
      setIsSubmitting(true);
      setShowConfirm(false);

      const res = await fetch('/api/reminders/overdue/record', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include'
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to record overdue reminders');
      }

      const data = await res.json();
      const recorded = data.recordedCount ?? 0;
      const skipped = data.skippedCount ?? 0;
      const failed = data.failedCount ?? 0;

      let msgText = '';
      if (failed > 0) {
        msgText = `${recorded} ${recorded === 1 ? 'reminder' : 'reminders'} recorded. ${failed} could not be recorded.`;
        if (skipped > 0) {
          msgText += ` ${skipped} ${skipped === 1 ? 'member was' : 'members were'} recently reminded.`;
        }
        setStatusMessage({ type: 'warning', text: msgText });
      } else {
        msgText = `${recorded} reminder ${recorded === 1 ? 'action' : 'actions'} recorded.`;
        if (skipped > 0) {
          msgText += ` ${skipped} ${skipped === 1 ? 'member was' : 'members were'} recently reminded.`;
        }
        setStatusMessage({ type: 'success', text: msgText });
      }

      if (onSuccess) {
        onSuccess();
      }

      // Refresh preview to reflect new cooldown state
      await fetchPreview();
    } catch (err: any) {
      console.error('Failed to record overdue reminders:', err);
      setStatusMessage({
        type: 'error',
        text: 'Unable to record reminders at this time. Please try again.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-paper border border-hairline p-4 sm:p-6 lg:p-8 max-w-xl w-full shadow-2xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-hairline">
          <div>
            <h3 className="font-display text-2xl uppercase text-forest">Overdue Dues</h3>
            {previewData && (
              <p className="font-body text-xs text-grid mt-1">
                {previewData.overdueMemberCount}{' '}
                {previewData.overdueMemberCount === 1 ? 'overdue member' : 'overdue members'} · ₹
                {previewData.overdueAmount.toLocaleString('en-IN')} overdue
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="text-grid hover:text-forest p-1 font-mono text-sm leading-none"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto py-4 space-y-4 font-body">
          {loading && (
            <div className="p-8 text-center text-grid font-mono text-xs uppercase tracking-widest">
              Loading overdue preview...
            </div>
          )}

          {error && (
            <div className="p-4 border border-coral/40 bg-coral/5 text-coral text-xs font-mono">
              {error}
            </div>
          )}

          {statusMessage && (
            <div
              className={`p-3 border text-xs font-mono ${
                statusMessage.type === 'success'
                  ? 'border-mint/50 bg-mint/10 text-forest'
                  : statusMessage.type === 'warning'
                  ? 'border-gold/50 bg-gold/10 text-forest'
                  : 'border-coral/50 bg-coral/10 text-coral'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {!loading && !error && previewData && (
            <>
              {/* Disabled Config Notice */}
              {!previewData.configActive && (
                <div className="p-3 border border-coral/40 bg-coral/5 text-coral text-xs font-mono">
                  <div className="font-semibold">Overdue reminders are currently disabled.</div>
                  <div className="text-grid text-[11px] mt-0.5">
                    Enable the Overdue reminder in Messages.
                  </div>
                </div>
              )}

              {/* Empty state */}
              {previewData.overdueMemberCount === 0 ? (
                <div className="py-12 text-center border border-hairline text-grid font-body text-sm">
                  No overdue dues right now.
                </div>
              ) : (
                <>
                  {/* Summary Bar */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 border border-hairline bg-paper/60 font-mono text-xs">
                    <div>
                      <div className="text-[10px] uppercase text-grid">Overdue Members</div>
                      <div className="text-forest font-semibold text-sm">
                        {previewData.overdueMemberCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-grid">Overdue Amount</div>
                      <div className="text-forest font-semibold text-sm">
                        ₹{previewData.overdueAmount.toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-grid">Ready to Record</div>
                      <div className="text-forest font-semibold text-sm">
                        {previewData.eligibleToRemindCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-grid">Recently Reminded</div>
                      <div className="text-forest font-semibold text-sm">
                        {previewData.recentlyRemindedCount}
                      </div>
                    </div>
                  </div>

                  {/* Template Preview (Read-only) */}
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-widest text-grid mb-1.5">
                      Reminder Template
                    </div>
                    <div className="p-3 border border-hairline bg-paper/40 font-body text-xs text-forest/90 select-none">
                      {previewData.templateText}
                    </div>
                  </div>

                  {/* Recipient List */}
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-widest text-grid mb-2">
                      Overdue Members ({previewData.members.length})
                    </div>
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {previewData.members.map((member) => (
                        <div
                          key={member.id}
                          className="p-3 border border-hairline bg-paper flex items-center justify-between gap-3 hover:border-grid/40 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-body font-semibold text-forest text-sm truncate">
                              {member.name}
                            </div>
                            <div className="flex items-center gap-2 font-mono text-xs text-grid mt-0.5">
                              <span className="text-coral font-medium">
                                Due ₹{member.pendingDues.toLocaleString('en-IN')}
                              </span>
                              <span>·</span>
                              <span>Due Date: {formatHumanDate(member.dueDate)}</span>
                            </div>
                          </div>
                          <div className="shrink-0">
                            {member.canRemind ? (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 border border-mint/50 font-mono text-[10px] uppercase tracking-widest text-forest bg-mint/5">
                                <span className="w-1.5 h-1.5 rounded-none bg-mint"></span>
                                READY
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 border border-grid/30 font-mono text-[10px] uppercase tracking-widest text-grid bg-paper">
                                <span className="w-1.5 h-1.5 rounded-none bg-grid/60"></span>
                                Recently reminded
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="pt-4 border-t border-hairline flex items-center justify-between gap-3">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Close
          </Button>

          {previewData && previewData.overdueMemberCount > 0 && (
            <Button
              onClick={() => setShowConfirm(true)}
              disabled={
                !previewData.configActive ||
                previewData.eligibleToRemindCount === 0 ||
                isSubmitting
              }
            >
              Record Overdue Reminders
            </Button>
          )}
        </div>
      </div>

      {/* Confirmation Dialog */}
      {showConfirm && previewData && (
        <div className="fixed inset-0 bg-paper/95 backdrop-blur-sm z-60 flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-paper border border-hairline p-6 max-w-md w-full shadow-2xl space-y-4">
            <h4 className="font-display text-xl uppercase text-forest">Confirm Reminder Recording</h4>
            <p className="font-body text-sm text-forest/90">
              Record reminder actions for {previewData.eligibleToRemindCount}{' '}
              {previewData.eligibleToRemindCount === 1 ? 'overdue member' : 'overdue members'}?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button onClick={handleRecord} disabled={isSubmitting}>
                {isSubmitting ? 'Recording...' : 'Record Reminders'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
