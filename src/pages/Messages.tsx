import React, { useState, useEffect, useMemo } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Table, Column } from '../components/Table';
import { StatusPill } from '../components/StatusPill';
import { Button } from '../components/Button';
import { MemberIdentity } from '../components/MemberIdentity';
import { CheckRemindersModal } from '../components/CheckRemindersModal';
import { LoadMoreButton } from '../components/LoadMoreButton';
import { Message, ReminderConfig } from '../types';
import { formatCompactDate, formatDisplayDateTime } from '../utils/dateUtils';
import { Info, ChevronDown, ChevronUp } from 'lucide-react';

export const Messages: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal states
  const [showCheckReminders, setShowCheckReminders] = useState(false);
  const [showBroadcast, setShowBroadcast] = useState(false);

  // Subtle helper note toggle
  const [showHelpNote, setShowHelpNote] = useState(false);
  const [showLegacyDetails, setShowLegacyDetails] = useState(false);

  // Reminder configs state
  const [configs, setConfigs] = useState<ReminderConfig[]>([]);
  const [configsLoading, setConfigsLoading] = useState(true);
  const [configsError, setConfigsError] = useState<string | null>(null);

  const fetchConfigs = async () => {
    try {
      setConfigsLoading(true);
      setConfigsError(null);
      const res = await fetch('/api/reminder-configs', { credentials: 'include' });
      
      const contentType = res.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response from server');
      }
      
      if (!res.ok) {
        throw new Error('Failed to fetch configs');
      }
      
      const data = await res.json();
      setConfigs(data);
    } catch (err: any) {
      console.error(err);
      setConfigsError(err.message || 'An error occurred');
    } finally {
      setConfigsLoading(false);
    }
  };

  useEffect(() => {
    fetchConfigs();
  }, []);

  const handleToggleConfig = async (type: string, currentActive: boolean) => {
    const nextValue = !currentActive;
    
    // Optimistic UI update
    setConfigs(prev => {
      const exists = prev.some(c => c.type === type);
      if (exists) {
        return prev.map(c => c.type === type ? { ...c, is_active: nextValue } : c);
      }
      return [...prev, { type: type as any, is_active: nextValue, template_text: '' }];
    });
    
    try {
      const res = await fetch(`/api/reminder-configs/${type}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ is_active: nextValue })
      });
      
      const contentType = res.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response from server');
      }
      
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to update config');
      }
      
      await fetchConfigs();
    } catch (err: any) {
      alert(err.message || 'Failed to update config');
      // Revert optimistic update on failure
      setConfigs(prev => prev.map(c => c.type === type ? { ...c, is_active: currentActive } : c));
    }
  };

  const fetchMessages = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/messages', { credentials: 'include' });
      
      const contentType = res.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Received non-JSON response from server');
      }

      if (!res.ok) {
        throw new Error('Failed to fetch messages');
      }

      const data = await res.json();
      setMessages(data);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMessages();
  }, []);

  // Delivery Stats calculation
  const thisMonth = new Date().toISOString().slice(0, 7);
  const monthMessages = messages.filter(m => m.sent_at.startsWith(thisMonth));
  const delivered = monthMessages.filter(m => 
    (m.status === 'Delivered' || m.status === 'DELIVERED') && 
    (m.isWebhookVerifiedDelivered === true || (Boolean(m.deliveredAt) && m.provider === 'meta'))
  ).length;
  const failed = monthMessages.filter(m => m.status === 'Failed' || m.status === 'FAILED').length;

  // Pagination / Load More state (20 initially, +20 on Load More across all viewports)
  const INITIAL_VISIBLE_COUNT = 20;
  const LOAD_MORE_STEP = 20;
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_COUNT);
  const [isExpanding, setIsExpanding] = useState<boolean>(false);

  // Reset pagination if messages list is fetched or replaced
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [messages.length]);

  const visibleMessages = useMemo(() => {
    return messages.slice(0, visibleCount);
  }, [messages, visibleCount]);

  const handleLoadMore = () => {
    setIsExpanding(true);
    setTimeout(() => {
      setVisibleCount((prev) => prev + LOAD_MORE_STEP);
      setIsExpanding(false);
    }, 120);
  };

  const columns: Column<Message>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (m) => (
        <span className="font-mono text-[11px] sm:text-xs text-forest whitespace-nowrap">
          {formatDisplayDateTime(m.sent_at)}
        </span>
      )
    },
    {
      key: 'member',
      header: 'Member',
      render: (m) => m.member ? (
        <MemberIdentity member={m.member} size="sm" subtitle="none" showAvatar={true} />
      ) : (
        <span className="font-semibold text-forest text-xs">Unknown</span>
      )
    },
    {
      key: 'type',
      header: 'Type',
      render: (m) => <span className="font-mono text-[10px] sm:text-xs text-grid uppercase whitespace-nowrap">{m.type}</span>
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusPill status={m.status} />
    }
  ];

  const reminderItems = [
    {
      type: '7-day',
      label: '7-Day Expiry Reminder',
      template: 'gym_expiry_7_day_reminder',
      shortSched: '7 days before expiry'
    },
    {
      type: '3-day',
      label: '3-Day Expiry Reminder',
      template: 'gym_expiry_3_day_reminder',
      shortSched: '3 days before expiry'
    },
    {
      type: 'expired',
      label: 'Expired Membership Reminder',
      template: 'gym_membership_expired_reminder',
      shortSched: '1 day after expiry'
    },
    {
      type: 'pending-dues',
      label: 'Pending Dues Reminder',
      template: 'gym_pending_dues_reminder',
      shortSched: 'For active dues members'
    }
  ];

  const legacyOverdue = configs.find(c => c.type === 'overdue');
  const paymentReceiptCfg = configs.find(c => c.type === 'payment-receipt');
  const isPaymentReceiptActive = paymentReceiptCfg ? paymentReceiptCfg.is_active : false;

  return (
    <div className="max-w-6xl mx-auto space-y-6 sm:space-y-8 animate-in fade-in duration-300">
      {/* 1. Header & Top Actions */}
      <PageHeader 
        title="Messages" 
        description="Communication settings" 
        action={
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <Button 
              variant="default" 
              onClick={() => setShowCheckReminders(true)}
              className="text-xs !bg-forest text-paper hover:!bg-forest/90 font-medium cursor-pointer min-h-[38px] justify-center px-3"
            >
              Check Reminders
            </Button>
            <Button 
              variant="outline" 
              onClick={() => setShowBroadcast(true)}
              className="text-xs cursor-pointer min-h-[38px] justify-center px-3"
            >
              Broadcast Notice
            </Button>
          </div>
        }
      />

      {/* 2. Reminder Configurations + Delivery Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6">
        {/* Reminder Configurations Panel */}
        <div className="lg:col-span-2 border border-hairline p-4 sm:p-5 bg-paper flex flex-col justify-between">
          <div>
            {/* Panel Top Header Bar */}
            <div className="flex items-center justify-between gap-3 mb-3 pb-3 border-b border-hairline">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-base sm:text-lg uppercase text-forest tracking-tight">
                  Reminder Configurations
                </h3>
                <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold">
                  Saved Preferences
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowHelpNote(!showHelpNote)}
                className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-grid hover:text-forest transition-colors cursor-pointer"
                title="Toggle information note"
              >
                <Info size={12} />
                <span className="hidden sm:inline">{showHelpNote ? 'Hide Note' : 'Info'}</span>
              </button>
            </div>

            {/* Collapsible Info Note */}
            {showHelpNote && (
              <div className="mb-3 p-2.5 bg-forest/5 border border-forest/15 text-[11px] font-mono text-forest/90 animate-in fade-in duration-150">
                <span>Saved preferences only. Automatic dispatch requires verified Meta WhatsApp credentials and member consent.</span>
              </div>
            )}

            {/* Compact Reminder Setting Cards */}
            <div className="space-y-2.5">
              {configsLoading ? (
                <div className="text-xs font-mono text-grid p-6 text-center">Loading configurations...</div>
              ) : configsError ? (
                <div className="text-xs font-mono text-coral p-4 text-center">{configsError}</div>
              ) : (
                reminderItems.map(item => {
                  const cfg = configs.find(c => c.type === item.type);
                  const isActive = cfg ? cfg.is_active : (item.type === '7-day' || item.type === '3-day');
                  return (
                    <div 
                      key={item.type} 
                      className="flex items-center justify-between p-2.5 sm:p-3 border border-hairline bg-paper/60 hover:border-forest/30 transition-colors gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-forest text-xs sm:text-sm truncate">
                            {item.label}
                          </span>
                          <span className={`font-mono text-[9px] uppercase px-1.5 py-0.2 border shrink-0 ${
                            isActive
                              ? 'border-forest/40 bg-forest/10 text-forest font-bold'
                              : 'border-hairline bg-paper text-grid'
                          }`}>
                            {isActive ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-grid mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{item.shortSched}</span>
                          <span className="opacity-40">•</span>
                          <span className="text-forest/70">{item.template}</span>
                        </div>
                      </div>

                      {/* Clean iOS/Minimalist Toggle */}
                      <button 
                        type="button"
                        onClick={() => handleToggleConfig(item.type, isActive)}
                        title={`Click to ${isActive ? 'disable' : 'enable'} ${item.label}`}
                        className={`relative inline-flex h-5 w-10 items-center border transition-colors cursor-pointer px-0.5 shrink-0 ${
                          isActive 
                            ? 'bg-forest border-forest' 
                            : 'bg-paper border-grid/40'
                        }`}
                        role="switch"
                        aria-checked={isActive}
                      >
                        <span className={`inline-block h-3.5 w-3.5 transform transition-transform ${
                          isActive 
                            ? 'translate-x-5 bg-paper' 
                            : 'translate-x-0.5 bg-grid'
                        }`} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Low-Emphasis Legacy Overdue Row */}
          {legacyOverdue && (
            <div className="mt-4 pt-3 border-t border-hairline/60">
              <div className="flex items-center justify-between p-2 sm:p-2.5 border border-dashed border-hairline bg-paper/30 gap-2">
                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-[10px] uppercase text-grid font-semibold truncate">
                    Legacy Overdue
                  </span>
                  <span className="font-mono text-[8px] uppercase px-1 py-0.2 border border-hairline text-grid shrink-0">
                    Archived
                  </span>
                  <span className="font-mono text-[9px] text-grid/80 hidden sm:inline">
                    · Saved: {legacyOverdue.is_active ? 'Enabled' : 'Disabled'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowLegacyDetails(!showLegacyDetails)}
                    className="font-mono text-[9px] uppercase text-grid hover:text-forest underline cursor-pointer"
                  >
                    {showLegacyDetails ? 'Hide' : 'Details'}
                  </button>
                  <button 
                    type="button"
                    onClick={() => handleToggleConfig('overdue', legacyOverdue.is_active)}
                    title="Toggle legacy overdue"
                    className={`relative inline-flex h-4 w-8 items-center border border-hairline transition-colors cursor-pointer px-0.5 shrink-0 ${
                      legacyOverdue.is_active ? 'bg-forest border-forest' : 'bg-paper border-grid/40'
                    }`}
                    role="switch"
                    aria-checked={legacyOverdue.is_active}
                  >
                    <span className={`inline-block h-2.5 w-2.5 transform transition-transform ${
                      legacyOverdue.is_active ? 'translate-x-4 bg-paper' : 'translate-x-0.5 bg-grid'
                    }`} />
                  </button>
                </div>
              </div>

              {showLegacyDetails && (
                <div className="mt-1 p-2 bg-paper/50 border border-hairline/60 text-[10px] font-mono text-grid space-y-1 animate-in fade-in duration-150">
                  <p>Preserved historical template preference.</p>
                  {legacyOverdue.template_text && (
                    <div className="p-1 bg-paper border border-hairline text-forest font-mono truncate text-[9px]">
                      {legacyOverdue.template_text}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Clean, Compact Delivery Stats Panel */}
        <div className="bg-forest text-paper p-4 sm:p-5 flex flex-col justify-between border border-forest shadow-sm">
          <div>
            <div className="flex items-center justify-between border-b border-paper/15 pb-2.5 mb-4">
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-mint font-semibold">
                  Delivery Stats
                </h3>
                <span className="font-mono text-[10px] opacity-70 block">This Month</span>
              </div>
              <span className="font-mono text-[9px] border border-paper/20 px-1.5 py-0.5 uppercase opacity-80">
                Webhook Verified
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-1 gap-4">
              <div className="flex items-baseline justify-between lg:border-b lg:border-paper/15 lg:pb-3">
                <span className="font-body text-xs sm:text-sm opacity-80">Delivered</span>
                <span className="font-display text-3xl sm:text-4xl text-mint font-bold tabular-nums">
                  {delivered}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-body text-xs sm:text-sm opacity-80">Failed</span>
                <span className="font-display text-3xl sm:text-4xl text-coral font-bold tabular-nums">
                  {failed}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-paper/15 font-mono text-[9px] opacity-60">
            Confirmed Meta Webhook events
          </div>
        </div>
      </div>

      {/* PAYMENT AUTOMATIONS */}
      <div className="border border-hairline p-4 sm:p-5 bg-paper">
        <div className="flex items-center justify-between gap-3 mb-3 pb-3 border-b border-hairline">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-base sm:text-lg uppercase text-forest tracking-tight">
              PAYMENT AUTOMATIONS
            </h3>
            <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold">
              Transactional
            </span>
          </div>
        </div>

        <div className="p-3 sm:p-4 border border-hairline bg-paper/60 hover:border-forest/30 transition-colors flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-forest text-xs sm:text-sm">
                Payment Received Receipt
              </span>
              <span className={`font-mono text-[9px] uppercase px-1.5 py-0.2 border shrink-0 ${
                isPaymentReceiptActive
                  ? 'border-forest/40 bg-forest/10 text-forest font-bold'
                  : 'border-hairline bg-paper text-grid'
              }`}>
                {isPaymentReceiptActive ? 'Enabled' : 'Disabled'}
              </span>
            </div>
            <p className="font-mono text-[10px] sm:text-xs text-grid mt-1">
              Automatically send WhatsApp receipt after any completed member payment.
            </p>
            <div className="font-mono text-[10px] text-forest/70 mt-1 flex items-center gap-2">
              <span>Template: gym_payment_received_receipt</span>
            </div>
          </div>

          <button 
            type="button"
            onClick={() => handleToggleConfig('payment-receipt', isPaymentReceiptActive)}
            title={`Click to ${isPaymentReceiptActive ? 'disable' : 'enable'} Payment Received Receipt`}
            className={`relative inline-flex h-5 w-10 items-center border transition-colors cursor-pointer px-0.5 shrink-0 ${
              isPaymentReceiptActive 
                ? 'bg-forest border-forest' 
                : 'bg-paper border-hairline'
            }`}
            role="switch"
            aria-checked={isPaymentReceiptActive}
          >
            <span 
              className={`inline-block h-3.5 w-3.5 transform transition-transform ${
                isPaymentReceiptActive 
                  ? 'translate-x-5 bg-paper' 
                  : 'translate-x-0.5 bg-grid'
              }`} 
            />
          </button>
        </div>
      </div>

      {/* 3. Message Log Table */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-lg sm:text-xl uppercase text-forest">Message Log</h3>
            <p className="font-mono text-[10px] text-grid">Communication history</p>
          </div>
          <span className="font-mono text-[10px] font-semibold px-2 py-0.5 bg-paper border border-hairline text-forest">
            {messages.length} {messages.length === 1 ? 'Record' : 'Records'}
          </span>
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs font-mono text-grid border border-hairline bg-paper/30">
            Loading messages...
          </div>
        ) : error ? (
          <div className="py-12 text-center text-xs font-mono text-coral border border-hairline bg-coral/5">
            {error}
          </div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-hairline bg-paper/30">
            <p className="font-body text-sm text-grid mb-1">No messages recorded.</p>
            <p className="font-mono text-[10px] text-grid/70 uppercase">
              Dispatched reminder logs will appear here.
            </p>
          </div>
        ) : (
          <>
            <Table columns={columns} data={visibleMessages} />
            <LoadMoreButton
              currentCount={visibleCount}
              totalCount={messages.length}
              step={LOAD_MORE_STEP}
              isLoading={isExpanding}
              onLoadMore={handleLoadMore}
              itemLabel="messages"
            />
          </>
        )}
      </div>

      {/* Check Reminders Modal */}
      <CheckRemindersModal 
        isOpen={showCheckReminders} 
        onClose={() => setShowCheckReminders(false)} 
      />

      {/* Broadcast Notice Modal */}
      {showBroadcast && (
        <div className="fixed inset-0 bg-paper/90 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-paper border border-hairline p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-hairline pb-3">
              <h3 className="font-display text-xl sm:text-2xl uppercase text-forest">Broadcast Notice</h3>
              <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 bg-coral/10 text-coral border border-coral/30 font-semibold">
                Disabled
              </span>
            </div>
            
            <div className="p-3 bg-forest/5 border border-hairline text-xs font-body text-forest space-y-1.5">
              <p className="font-semibold text-xs">Simulated broadcasts disabled.</p>
              <p className="text-grid text-[11px] leading-relaxed">
                Bulk WhatsApp dispatch requires pre-approved Meta marketing templates and verified opt-in recipients.
              </p>
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="outline" className="w-full" onClick={() => setShowBroadcast(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
