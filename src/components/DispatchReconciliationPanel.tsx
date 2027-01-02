import React, { useCallback, useEffect, useState } from 'react';

interface UnresolvedDispatch {
  id: string;
  cycleId: string | null;
  reminderType: string;
  templateName: string | null;
  providerStatus: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
}

interface UnresolvedReceipt {
  paymentId: string;
  status: string;
  providerStatus: string | null;
  attemptCount: number;
  maxAttempts: number;
  updatedAt: string;
}

const privilegedRoles = new Set(['admin', 'owner', 'super_admin']);

export const DispatchReconciliationPanel: React.FC<{ user: { role: string; gymId?: string } | null }> = ({ user }) => {
  const [dispatches, setDispatches] = useState<UnresolvedDispatch[]>([]);
  const [receipts, setReceipts] = useState<UnresolvedReceipt[]>([]);
  const [receiptCounts, setReceiptCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [providerIds, setProviderIds] = useState<Record<string, string>>({});
  const canReview = Boolean(user?.gymId && privilegedRoles.has(user.role));

  const refresh = useCallback(async () => {
    if (!canReview) return;
    setLoading(true);
    setError(null);
    try {
      const [dispatchResponse, receiptResponse, summaryResponse] = await Promise.all([
        fetch('/api/automation/unresolved-dispatches', { credentials: 'include' }),
        fetch('/api/automation/unresolved-payment-receipts', { credentials: 'include' }),
        fetch('/api/automation/payment-receipt-summary', { credentials: 'include' }),
      ]);
      const [dispatchBody, receiptBody, summaryBody] = await Promise.all([
        dispatchResponse.json().catch(() => ({})), receiptResponse.json().catch(() => ({})),
        summaryResponse.json().catch(() => ({})),
      ]);
      if (!dispatchResponse.ok || !receiptResponse.ok || !summaryResponse.ok) {
        throw new Error(dispatchBody.error || receiptBody.error || summaryBody.error || 'Unable to load reconciliation work');
      }
      setDispatches(dispatchBody.dispatches || []);
      setReceipts(receiptBody.receipts || []);
      setReceiptCounts(summaryBody.statuses || {});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load reconciliation work');
    } finally {
      setLoading(false);
    }
  }, [canReview]);

  useEffect(() => { void refresh(); }, [refresh]);

  const submitDecision = async (kind: 'dispatch' | 'receipt', id: string, decision: 'confirmed_sent' | 'confirmed_not_sent') => {
    const key = `${kind}:${id}`;
    const note = evidence[key]?.trim() || '';
    if (note.length < 8) {
      setError('Add at least eight characters of provider evidence before resolving an item.');
      return;
    }
    const providerMessageId = providerIds[key]?.trim();
    if (decision === 'confirmed_sent' && !providerMessageId) {
      setError('Enter the provider message ID before confirming a send.');
      return;
    }
    setBusyKey(key);
    setError(null);
    try {
      const path = kind === 'dispatch'
        ? `/api/automation/dispatches/${encodeURIComponent(id)}/reconcile`
        : `/api/automation/payment-receipts/${encodeURIComponent(id)}/reconcile`;
      const response = await fetch(path, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, evidence: note,
          ...(decision === 'confirmed_sent' ? { providerMessageId } : {}) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Reconciliation failed (${response.status})`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save reconciliation decision');
    } finally {
      setBusyKey(null);
    }
  };

  if (!canReview) return null;

  const renderDecisionFields = (kind: 'dispatch' | 'receipt', id: string) => {
    const key = `${kind}:${id}`;
    return (
      <div className="mt-3 grid gap-2">
        <label className="grid gap-1 text-[10px] font-mono text-grid">
          Provider evidence (8–500 characters)
          <textarea className="min-h-16 border border-hairline bg-paper px-2 py-1 text-xs text-forest" maxLength={500}
            value={evidence[key] || ''} onChange={event => setEvidence(old => ({ ...old, [key]: event.target.value }))} />
        </label>
        <label className="grid gap-1 text-[10px] font-mono text-grid">
          Provider message ID (required only to confirm sent)
          <input className="border border-hairline bg-paper px-2 py-1 text-xs text-forest" maxLength={255}
            value={providerIds[key] || ''} onChange={event => setProviderIds(old => ({ ...old, [key]: event.target.value }))} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busyKey === key} onClick={() => void submitDecision(kind, id, 'confirmed_sent')}
            className="border border-forest bg-forest px-3 py-1.5 text-[10px] font-mono uppercase text-paper disabled:opacity-50">
            Confirm sent
          </button>
          <button type="button" disabled={busyKey === key} onClick={() => void submitDecision(kind, id, 'confirmed_not_sent')}
            className="border border-hairline px-3 py-1.5 text-[10px] font-mono uppercase text-forest disabled:opacity-50">
            Confirm not sent
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="space-y-4 border border-hairline bg-paper p-4 sm:p-5" aria-labelledby="dispatch-reconciliation-title">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 id="dispatch-reconciliation-title" className="font-display text-lg uppercase text-forest">Provider outcome review</h3>
          <p className="font-mono text-[10px] text-grid">Resolving an item records an operator decision. It never resends a message.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading}
          className="border border-hairline px-3 py-1.5 text-[10px] font-mono uppercase text-forest disabled:opacity-50">
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {error && <p role="alert" className="border border-coral/30 bg-coral/5 p-2 text-xs text-coral">{error}</p>}
      {Object.keys(receiptCounts).length > 0 && (
        <p className="font-mono text-[10px] text-grid" aria-label="Receipt outbox counts">
          Receipt outbox · {Object.entries(receiptCounts).map(([status, count]) => `${status}: ${count}`).join(' · ')}
        </p>
      )}
      {!loading && dispatches.length === 0 && receipts.length === 0 && !error &&
        <p className="font-mono text-xs text-grid">No unresolved provider outcomes for this gym.</p>}
      {dispatches.map(item => (
        <article key={`dispatch:${item.id}`} className="border border-hairline/70 p-3">
          <p className="font-mono text-xs text-forest">Reminder dispatch · {item.reminderType} · {item.providerStatus || 'unknown'}</p>
          <p className="mt-1 font-mono text-[10px] text-grid">Attempt {item.attemptCount}/{item.maxAttempts} · Last attempt {item.lastAttemptAt ? new Date(item.lastAttemptAt).toLocaleString('en-IN') : 'not recorded'}</p>
          {renderDecisionFields('dispatch', item.id)}
        </article>
      ))}
      {receipts.map(item => (
        <article key={`receipt:${item.paymentId}`} className="border border-hairline/70 p-3">
          <p className="font-mono text-xs text-forest">Payment receipt · {item.status} · {item.providerStatus || 'unknown'}</p>
          <p className="mt-1 font-mono text-[10px] text-grid">Attempt {item.attemptCount}/{item.maxAttempts} · Updated {new Date(item.updatedAt).toLocaleString('en-IN')}</p>
          {renderDecisionFields('receipt', item.paymentId)}
        </article>
      ))}
    </section>
  );
};
