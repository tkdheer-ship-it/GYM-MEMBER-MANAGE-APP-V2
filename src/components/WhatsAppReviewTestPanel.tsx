import React, { useState, useEffect } from 'react';
import { Member } from '../types';
import { Button } from './Button';
import { useAuth } from '../contexts/AuthContext';
import { 
  Send, 
  Smartphone, 
  CheckCircle2, 
  AlertCircle, 
  Info, 
  ChevronDown, 
  ChevronUp,
  ShieldCheck,
  FileText,
  Calendar,
  User as UserIcon,
  Building2
} from 'lucide-react';

interface WhatsAppReviewTestPanelProps {
  members: Member[];
  onMessageSent?: () => void;
}

type SupportedTemplate = 'hello_world' | 'gym_membership_expiry_reminder';

interface TestApiResponse {
  ok: boolean;
  status?: string;
  messageId?: string;
  failureReason?: string;
  error?: string;
  timestamp?: string;
  rawPayload?: any;
}

export const WhatsAppReviewTestPanel: React.FC<WhatsAppReviewTestPanelProps> = ({
  members,
  onMessageSent,
}) => {
  const { gym } = useAuth();
  const [testSendEnabled, setTestSendEnabled] = useState<boolean>(false);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(true);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [selectedTemplate, setSelectedTemplate] = useState<SupportedTemplate>('hello_world');

  // Fields for gym_membership_expiry_reminder
  const [memberName, setMemberName] = useState<string>('');
  const [gymName, setGymName] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');

  const [sending, setSending] = useState<boolean>(false);
  const [apiResult, setApiResult] = useState<TestApiResponse | null>(null);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);

  // Check backend ENABLE_WHATSAPP_TEST_SEND configuration
  useEffect(() => {
    let isMounted = true;
    const checkConfig = async () => {
      try {
        setCheckingStatus(true);
        const res = await fetch('/api/messages/test-whatsapp', {
          credentials: 'include',
        });
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setTestSendEnabled(Boolean(data.enabled));
          }
        } else {
          if (isMounted) {
            setTestSendEnabled(false);
          }
        }
      } catch (err) {
        console.error('Error checking test-whatsapp status:', err);
        if (isMounted) {
          setTestSendEnabled(false);
        }
      } finally {
        if (isMounted) {
          setCheckingStatus(false);
        }
      }
    };

    checkConfig();
    return () => {
      isMounted = false;
    };
  }, []);

  // Update default gym name when auth loads gym
  useEffect(() => {
    if (gym?.name && !gymName) {
      setGymName(gym.name);
    }
  }, [gym?.name]);

  const selectedMember = members.find((m) => m.id === selectedMemberId);
  const hasValidPhone = Boolean(selectedMember?.phone && selectedMember.phone.trim().length >= 8);

  // Handle member selection change
  const handleMemberChange = (memberId: string) => {
    setSelectedMemberId(memberId);
    setApiResult(null);

    const mem = members.find((m) => m.id === memberId);
    if (mem) {
      setMemberName(mem.name || '');
      setExpiryDate(mem.expiry_date || '');
      if (gym?.name) {
        setGymName(gym.name);
      }
    }
  };

  // Validation check for parameters
  const isReminder = selectedTemplate === 'gym_membership_expiry_reminder';
  const hasValidReminderParams = !isReminder || (
    Boolean(memberName.trim()) && 
    Boolean(gymName.trim()) && 
    Boolean(expiryDate.trim())
  );

  const isSendDisabled = 
    !testSendEnabled || 
    sending || 
    !selectedMemberId || 
    !hasValidPhone || 
    !hasValidReminderParams;

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSendDisabled) {
      return;
    }

    setSending(true);
    setApiResult(null);

    // Prepare body parameters in the exact approved order:
    // Parameter 1: Member name
    // Parameter 2: Gym name
    // Parameter 3: Membership expiry date
    const bodyParameters: string[] = isReminder
      ? [memberName.trim(), gymName.trim(), expiryDate.trim()]
      : [];

    // Exact language code confirmed from Meta GET message_templates API:
    // - gym_membership_expiry_reminder: 'en'
    // - hello_world: 'en_US'
    const languageCode = selectedTemplate === 'gym_membership_expiry_reminder' ? 'en' : 'en_US';

    const requestPayload = {
      memberId: selectedMemberId,
      templateName: selectedTemplate,
      languageCode,
      bodyParameters,
    };

    try {
      const res = await fetch('/api/messages/test-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(requestPayload),
      });

      const data = await res.json().catch(() => ({}));
      const timestamp = new Date().toISOString();

      if (res.ok && data.ok) {
        setApiResult({
          ok: true,
          status: data.status || 'SENT',
          messageId: data.messageId,
          timestamp,
          rawPayload: data,
        });
        onMessageSent?.();
      } else {
        setApiResult({
          ok: false,
          status: data.status || 'FAILED',
          failureReason: data.failureReason || data.error || `HTTP ${res.status} error`,
          messageId: data.messageId,
          timestamp,
          rawPayload: data,
        });
        onMessageSent?.();
      }
    } catch (err: any) {
      console.error('Error sending WhatsApp test:', err);
      setApiResult({
        ok: false,
        status: 'FAILED',
        failureReason: err.message || 'Network error sending test message',
        timestamp: new Date().toISOString(),
        rawPayload: { error: err.message },
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border border-hairline bg-paper p-6 space-y-6 shadow-sm">
      {/* Header & Status */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-hairline">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-display text-xl uppercase text-forest tracking-tight">
              WhatsApp App Review Demo
            </h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono uppercase bg-forest/5 text-forest border border-hairline">
              <ShieldCheck className="w-3 h-3 text-forest" />
              Admin Only
            </span>
          </div>
          <p className="font-body text-xs text-grid mt-1">
            Test Meta-approved WhatsApp Cloud API templates with authorized recipients in a controlled environment.
          </p>
        </div>

        <div>
          {checkingStatus ? (
            <span className="font-mono text-[10px] uppercase text-grid">
              Checking env...
            </span>
          ) : testSendEnabled ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider bg-mint/10 border border-mint/40 text-forest">
              <span className="w-2 h-2 rounded-full bg-mint animate-pulse" />
              ENABLE_WHATSAPP_TEST_SEND: ACTIVE
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider bg-gold/15 border border-gold/40 text-forest">
              <span className="w-2 h-2 rounded-full bg-gold" />
              ENABLE_WHATSAPP_TEST_SEND: DISABLED
            </span>
          )}
        </div>
      </div>

      {/* Notice when disabled */}
      {!checkingStatus && !testSendEnabled && (
        <div className="flex items-start gap-3 p-3 bg-gold/10 border border-gold/30 text-xs font-body text-forest">
          <Info className="w-4 h-4 text-gold shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">WhatsApp test sending is disabled on this server.</p>
            <p className="text-grid mt-0.5">
              The send button is disabled because <code className="font-mono font-bold">ENABLE_WHATSAPP_TEST_SEND</code> is currently <code className="font-mono font-bold">false</code>. Set <code className="font-mono font-bold">ENABLE_WHATSAPP_TEST_SEND=true</code> in your environment variables to enable live test sends.
            </p>
          </div>
        </div>
      )}

      {/* Configuration & Selection Form */}
      <form onSubmit={handleSendTest} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Member selector */}
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-grid mb-1.5">
              1. Select Authorized Test Member
            </label>
            <select
              value={selectedMemberId}
              onChange={(e) => handleMemberChange(e.target.value)}
              className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest font-body"
            >
              <option value="">-- Choose registered test recipient --</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} {m.phone ? `(${m.phone})` : '(No phone registered)'}
                </option>
              ))}
            </select>
            <p className="font-mono text-[10px] text-grid mt-1 flex items-center gap-1">
              <Smartphone className="w-3 h-3 inline text-forest" />
              Recipient phone must be registered as an authorized test recipient in Meta Developer Dashboard.
            </p>
          </div>

          {/* Template selector */}
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-grid mb-1.5">
              2. Select Approved WhatsApp Template
            </label>
            <select
              value={selectedTemplate}
              onChange={(e) => {
                setSelectedTemplate(e.target.value as SupportedTemplate);
                setApiResult(null);
              }}
              className="w-full border border-hairline bg-transparent px-3 py-2 text-sm focus:outline-none focus:border-forest font-body font-mono"
            >
              <option value="hello_world">hello_world (Standard Utility Verification)</option>
              <option value="gym_membership_expiry_reminder">gym_membership_expiry_reminder (Membership Expiry Reminder)</option>
            </select>
            <p className="font-mono text-[10px] text-grid mt-1 flex items-center gap-1">
              <FileText className="w-3 h-3 inline text-forest" />
              Pre-approved template registered in Meta WhatsApp Manager.
            </p>
          </div>
        </div>

        {/* Template metadata details card */}
        <div className="border border-hairline bg-forest/5 p-4 text-xs font-mono space-y-2 text-forest">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/60 pb-2">
            <div>
              <span className="text-grid uppercase text-[10px] mr-2">Template Name:</span>
              <span className="font-bold">{selectedTemplate}</span>
            </div>
            <div>
              <span className="text-grid uppercase text-[10px] mr-2">Language Code:</span>
              <span className="font-bold">
                {selectedTemplate === 'gym_membership_expiry_reminder' ? 'en' : 'en_US'}
              </span>
            </div>
            <div>
              <span className="text-grid uppercase text-[10px] mr-2">Category:</span>
              <span>{isReminder ? 'Utility (Reminder)' : 'Utility (Standard)'}</span>
            </div>
          </div>

          {isReminder ? (
            <div className="text-[11px] space-y-2 font-body">
              <div className="bg-paper/80 p-3 border border-hairline rounded space-y-2">
                <div>
                  <span className="font-mono uppercase text-[9px] text-grid tracking-wider block font-semibold">
                    Header:
                  </span>
                  <span className="font-mono text-[11px] font-bold text-forest">
                    Membership Expiry Reminder
                  </span>
                </div>
                <div>
                  <span className="font-mono uppercase text-[9px] text-grid tracking-wider block font-semibold">
                    Body:
                  </span>
                  <p className="text-forest font-mono text-[11px] leading-relaxed">
                    Hello {'{{1}}'}, your membership at {'{{2}}'} expires on {'{{3}}'}. Please contact your gym for assistance with your membership. Thank you!
                  </p>
                </div>
                <div>
                  <span className="font-mono uppercase text-[9px] text-grid tracking-wider block font-semibold">
                    Footer:
                  </span>
                  <span className="font-mono text-[10px] text-grid">
                    Sent by your gym
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-[11px] space-y-1 font-body">
              <span className="font-mono uppercase text-[10px] text-grid block font-semibold">
                Approved Template Body:
              </span>
              <p className="text-forest bg-paper/80 p-2 border border-hairline rounded font-mono text-[11px]">
                "Hello World. Welcome and congratulations! This message demonstrates your ability to send a WhatsApp message using the Cloud API."
              </p>
            </div>
          )}
        </div>

        {/* Three parameters for gym_membership_expiry_reminder */}
        {isReminder && (
          <div className="border border-hairline bg-paper/50 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-forest font-semibold flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-forest" />
                Template Parameters (Order: {'{{1}}'}, {'{{2}}'}, {'{{3}}'})
              </span>
              <span className="font-mono text-[10px] text-grid">
                Pre-filled from selected member & gym
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Field 1: Member Name */}
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-grid mb-1">
                  <span className="text-forest font-bold mr-1">{'{{1}}'}</span> Member Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-grid absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="w-full border border-hairline bg-paper pl-8 pr-3 py-2 text-sm focus:outline-none focus:border-forest font-body"
                    required
                  />
                </div>
              </div>

              {/* Field 2: Gym Name */}
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-grid mb-1">
                  <span className="text-forest font-bold mr-1">{'{{2}}'}</span> Gym Name
                </label>
                <div className="relative">
                  <Building2 className="w-4 h-4 text-grid absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={gymName}
                    onChange={(e) => setGymName(e.target.value)}
                    placeholder="e.g. Iron Paradise Gym"
                    className="w-full border border-hairline bg-paper pl-8 pr-3 py-2 text-sm focus:outline-none focus:border-forest font-body"
                    required
                  />
                </div>
              </div>

              {/* Field 3: Expiry Date */}
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-grid mb-1">
                  <span className="text-forest font-bold mr-1">{'{{3}}'}</span> Expiry Date
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-grid absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    placeholder="YYYY-MM-DD (e.g. 2026-10-31)"
                    className="w-full border border-hairline bg-paper pl-8 pr-3 py-2 text-sm focus:outline-none focus:border-forest font-body"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Live Message Preview */}
            <div className="pt-2 border-t border-hairline/60">
              <span className="font-mono text-[10px] uppercase text-grid block mb-2">
                Live Substituted Message Preview:
              </span>
              <div className="p-3.5 bg-forest/5 border border-hairline rounded space-y-2.5">
                <div className="font-mono text-xs font-bold uppercase tracking-wide text-forest border-b border-hairline/60 pb-1.5">
                  Membership Expiry Reminder
                </div>
                <p className="text-xs font-body text-forest leading-relaxed">
                  Hello <strong className="font-semibold text-forest underline">{memberName || '{{1}}'}</strong>, your membership at <strong className="font-semibold text-forest underline">{gymName || '{{2}}'}</strong> expires on <strong className="font-semibold text-forest underline">{expiryDate || '{{3}}'}</strong>. Please contact your gym for assistance with your membership. Thank you!
                </p>
                <div className="font-mono text-[10px] text-grid pt-1.5 border-t border-hairline/60">
                  Sent by your gym
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Selected member confirmation warning if missing phone */}
        {selectedMember && !hasValidPhone && (
          <div className="flex items-center gap-2 p-2 bg-coral/10 border border-coral/30 text-coral text-xs font-body">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>The selected member ({selectedMember.name}) has no valid phone number on record. WhatsApp messages require an Indian phone number with 10 digits.</span>
          </div>
        )}

        {/* Missing parameter alert if reminder selected and fields blank */}
        {isReminder && selectedMemberId && !hasValidReminderParams && (
          <div className="flex items-center gap-2 p-2 bg-gold/15 border border-gold/40 text-forest text-xs font-body">
            <AlertCircle className="w-4 h-4 text-gold shrink-0" />
            <span>Please provide Member Name, Gym Name, and Expiry Date for the template parameters before sending.</span>
          </div>
        )}

        {/* Action button */}
        <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="text-xs font-body text-grid">
            Endpoint: <code className="font-mono bg-forest/5 px-1 py-0.5">POST /api/messages/test-whatsapp</code>
          </div>

          <Button
            type="submit"
            disabled={isSendDisabled}
            className="flex items-center justify-center gap-2 !px-6 !py-3"
          >
            <Send className="w-3.5 h-3.5" />
            {sending
              ? 'Sending Template...'
              : `Send ${selectedTemplate} Template`}
          </Button>
        </div>
      </form>

      {/* Actual API Result Card */}
      {apiResult && (
        <div
          className={`p-4 border text-xs font-body space-y-3 transition-all ${
            apiResult.ok
              ? 'bg-mint/5 border-mint/40 text-forest'
              : 'bg-coral/5 border-coral/40 text-forest'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              {apiResult.ok ? (
                <CheckCircle2 className="w-5 h-5 text-forest shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-coral shrink-0" />
              )}
              <div>
                <span className="font-display text-sm uppercase tracking-wide font-bold">
                  API Response: {apiResult.status || (apiResult.ok ? 'SENT' : 'FAILED')}
                </span>
                {apiResult.timestamp && (
                  <span className="font-mono text-[10px] text-grid ml-2">
                    {new Date(apiResult.timestamp).toLocaleTimeString()}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowRawJson(!showRawJson)}
              className="font-mono text-[10px] uppercase underline text-grid hover:text-forest flex items-center gap-1"
            >
              {showRawJson ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              {showRawJson ? 'Hide Raw JSON' : 'Show Raw JSON'}
            </button>
          </div>

          {/* Explicit delivery notice per WhatsApp Platform Policies */}
          {apiResult.ok ? (
            <div className="space-y-1.5 pt-1">
              <p className="font-semibold text-forest">
                Template message was accepted by the Meta Graph API with status: <span className="font-mono font-bold bg-mint/20 px-1.5 py-0.5">SENT</span>.
              </p>
              <p className="text-grid text-[11px] leading-relaxed">
                <strong>Important Policy Disclosure:</strong> In accordance with Meta WhatsApp Platform architecture, an accepted message is acknowledged as <em>SENT</em> (accepted by server), not <em>DELIVERED</em>. Final device delivery receipts are confirmed asynchronously through Meta Webhooks and will update the message log below once acknowledged by the recipient device.
              </p>
              {apiResult.messageId && (
                <div className="font-mono text-[11px] mt-1 bg-paper/80 p-2 border border-hairline">
                  <span className="text-grid uppercase text-[10px] block">Meta Provider Message ID:</span>
                  <span className="select-all font-bold text-forest">{apiResult.messageId}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5 pt-1">
              <p className="font-semibold text-coral">
                Message submission failed.
              </p>
              {apiResult.failureReason && (
                <p className="text-forest text-[11px]">
                  <strong>Reason:</strong> {apiResult.failureReason}
                </p>
              )}
            </div>
          )}

          {/* Collapsible raw JSON response */}
          {showRawJson && (
            <div className="mt-2 pt-2 border-t border-hairline/60">
              <span className="font-mono text-[10px] uppercase text-grid block mb-1">
                Actual HTTP Response Payload:
              </span>
              <pre className="font-mono text-[11px] p-3 bg-paper border border-hairline overflow-x-auto text-forest">
                {JSON.stringify(apiResult.rawPayload || apiResult, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
