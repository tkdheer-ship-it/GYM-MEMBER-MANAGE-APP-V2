import React from 'react';
import { DryRunResponse, DryRunReminderTypeResult, DryRunCandidateEvaluation } from '../types';
import { Button } from './Button';

interface AutomationDryRunSectionProps {
  data: DryRunResponse;
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export const AutomationDryRunSection: React.FC<AutomationDryRunSectionProps> = ({
  data,
  loading,
  onRefresh,
  onClose,
}) => {
  const { gym, overallSummary, productionBlockers, reminders, evaluationTimestamp, today, timezone } = data;

  const renderCandidateRow = (candidate: DryRunCandidateEvaluation) => {
    const isEligible = candidate.eligibilityStatus === 'ELIGIBLE';

    return (
      <div 
        key={candidate.memberId} 
        className={`border p-4 space-y-3 transition-colors ${
          isEligible ? 'border-forest/40 bg-forest/5' : 'border-hairline bg-paper/60'
        }`}
      >
        {/* Header row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/70 pb-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-forest text-sm">{candidate.memberName}</span>
            <span className="font-mono text-xs text-grid">({candidate.maskedPhone})</span>
            <span className="font-mono text-[10px] px-1.5 py-0.2 border border-hairline uppercase bg-paper text-forest">
              {candidate.plan} Plan
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Eligibility Badge */}
            <span 
              className={`font-mono text-[10px] font-bold uppercase px-2 py-0.5 border ${
                isEligible 
                  ? 'border-forest bg-forest/20 text-forest' 
                  : 'border-coral/50 bg-coral/10 text-coral'
              }`}
            >
              {candidate.eligibilityStatus}
            </span>

            {/* Consent Status Badge */}
            <span 
              className={`font-mono text-[10px] px-2 py-0.5 border ${
                candidate.consent.status === 'Consent Verified'
                  ? 'border-forest/40 bg-forest/10 text-forest font-semibold'
                  : candidate.consent.status === 'Opted Out'
                  ? 'border-coral/40 bg-coral/10 text-coral font-semibold'
                  : 'border-hairline bg-paper text-grid'
              }`}
            >
              {candidate.consent.status}
            </span>

            {/* Template Data Readiness Badge */}
            <span 
              className={`font-mono text-[10px] px-1.5 py-0.2 border ${
                candidate.templateData.isReady
                  ? 'border-forest/30 bg-paper text-forest'
                  : 'border-coral/30 bg-coral/5 text-coral'
              }`}
            >
              {candidate.templateData.isReady ? 'Template Data Complete' : 'Template Data Incomplete'}
            </span>
          </div>
        </div>

        {/* Details & Metadata row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono text-grid">
          <div>
            {candidate.details.expiryDateFormatted && (
              <div>
                Target Expiry: <strong className="text-forest">{candidate.details.expiryDateFormatted}</strong> ({candidate.details.expiryDate})
              </div>
            )}
            {candidate.details.renewalFee !== undefined && (
              <div>
                Mapped Renewal Fee: <strong className="text-forest">₹{candidate.details.renewalFee}</strong>
              </div>
            )}
            {candidate.details.gymContact && (
              <div>
                Gym Contact: <strong className="text-forest">{candidate.details.gymContact}</strong>
              </div>
            )}
            {candidate.details.pendingDues !== undefined && (
              <div className="space-y-0.5">
                <div>
                  Dues Breakdown: Fee <strong className="text-forest">₹{candidate.details.totalFee}</strong> | Paid <strong className="text-forest">₹{candidate.details.amountPaid}</strong> | Pending <strong className="text-coral">₹{candidate.details.pendingDues}</strong>
                </div>
                <div>
                  Due Date Status: <strong className="text-forest">{candidate.details.dueDateFormatted || 'None recorded'}</strong>
                  {candidate.details.dueCategory === 'OVERDUE' && (
                    <span className="ml-1 text-coral font-bold">(Past Due Date)</span>
                  )}
                  {candidate.details.dueCategory === 'UNPAID_CURRENT' && (
                    <span className="ml-1 text-forest font-bold">(Current Term)</span>
                  )}
                  {candidate.details.dueCategory === 'NO_DUE_DATE' && (
                    <span className="ml-1 text-grid">(Unspecified Due Date)</span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div>
            <div>
              Consent Source: <span className="text-forest">{candidate.consent.source || 'None recorded'}</span>
            </div>
            <div>
              Phone Normalized Match: <span className={candidate.consent.phoneMatch ? 'text-forest font-bold' : 'text-coral font-bold'}>
                {candidate.consent.phoneMatch ? 'Yes (Verified)' : 'No / Mismatch'}
              </span>
            </div>
            {candidate.duplicateRisk.hasPriorSend && (
              <div className="text-gold font-semibold mt-1">
                ⚠ {candidate.duplicateRisk.warning}
              </div>
            )}
            {candidate.duplicateRisk.cycleRiskNote && (
              <div className="text-gold/90 text-[11px] mt-1">
                ℹ {candidate.duplicateRisk.cycleRiskNote}
              </div>
            )}
          </div>
        </div>

        {/* Blockers list (if any) */}
        {candidate.blockReasons.length > 0 && (
          <div className="mt-2 p-2.5 bg-coral/5 border border-coral/20 text-xs font-mono space-y-1">
            <span className="text-coral font-bold uppercase text-[10px] block">Dispatch Blockers ({candidate.blockReasons.length}):</span>
            <ul className="list-disc list-inside space-y-0.5 text-coral/90">
              {candidate.blockReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };

  const renderReminderCard = (rem: DryRunReminderTypeResult) => {
    const isPrefActive = rem.preferenceState.is_active;

    return (
      <div key={rem.type} className="border border-hairline bg-paper p-6 space-y-5 shadow-sm">
        {/* Card Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <div className="flex items-center gap-2">
              <h4 className="font-display text-xl uppercase text-forest">{rem.title}</h4>
              <span 
                className={`font-mono text-[10px] uppercase px-2 py-0.5 border font-semibold ${
                  isPrefActive 
                    ? 'border-forest/30 bg-forest/10 text-forest' 
                    : 'border-coral/40 bg-coral/10 text-coral'
                }`}
              >
                {rem.preferenceState.label}
              </span>
            </div>
            <p className="font-mono text-xs text-grid mt-1">
              Condition: <strong className="text-forest">{rem.targetCondition}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <div className="px-2.5 py-1 bg-paper border border-hairline text-grid">
              Qualifying: <strong className="text-forest">{rem.qualifyingCount}</strong>
            </div>
            <div className="px-2.5 py-1 bg-forest/5 border border-forest/20 text-forest">
              Eligible: <strong className="text-forest font-bold">{rem.eligibleCount}</strong>
            </div>
            <div className="px-2.5 py-1 bg-coral/5 border border-coral/20 text-coral">
              Blocked: <strong className="text-coral font-bold">{rem.blockedCount}</strong>
            </div>
          </div>
        </div>

        {/* Template metadata banner */}
        <div className="p-3 bg-forest/5 border border-hairline text-xs font-mono flex flex-wrap items-center justify-between gap-2">
          <div>
            Meta Approved Template: <strong className="text-forest">{rem.templateName}</strong> (lang: {rem.language})
          </div>
          <div className="text-grid">
            All parameters verified against Meta specifications
          </div>
        </div>

        {/* Configuration warnings banner */}
        {rem.missingConfigWarnings.length > 0 && (
          <div className="p-3 bg-coral/5 border border-coral/20 text-xs font-mono text-coral space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <span>⚠</span>
              <span>Configuration Warnings:</span>
            </div>
            <ul className="list-disc list-inside text-[11px] space-y-0.5">
              {rem.missingConfigWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Possible Duplicate warnings banner */}
        {rem.possibleDuplicateWarnings.length > 0 && (
          <div className="p-3 bg-gold/10 border border-gold/30 text-xs font-mono text-gold space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <span>⚠</span>
              <span>Possible Duplicate Warning ({rem.possibleDuplicateWarnings.length} candidate{rem.possibleDuplicateWarnings.length > 1 ? 's' : ''}):</span>
            </div>
            <ul className="list-disc list-inside text-[11px] space-y-0.5">
              {rem.possibleDuplicateWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Candidates List */}
        <div>
          <h5 className="font-mono text-xs uppercase text-forest font-semibold mb-3">
            Candidate Evaluations ({rem.candidates.length})
          </h5>

          {rem.candidates.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-hairline bg-paper/40 font-mono text-xs text-grid">
              No qualifying candidates found for this reminder rule in gym {gym.name}.
            </div>
          ) : (
            <div className="space-y-3">
              {rem.candidates.map(candidate => renderCandidateRow(candidate))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="border-2 border-forest p-6 sm:p-8 bg-paper space-y-8 animate-in fade-in duration-300">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-hairline pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-2xl uppercase text-forest tracking-tight">
              AUTOMATION DRY RUN — NO MESSAGES SENT
            </h3>
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 bg-forest text-paper font-bold">
              Read-Only Engine
            </span>
          </div>
          <p className="font-mono text-xs text-grid mt-1">
            Manual simulation and eligibility evaluation for gym: <strong className="text-forest">{gym.name}</strong> ({gym.id}) | Evaluation Time: <strong className="text-forest">{new Date(evaluationTimestamp).toLocaleString('en-IN')}</strong> ({timezone})
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button 
            variant="outline" 
            onClick={onRefresh} 
            loading={loading}
            className="text-xs !px-3 !py-1.5"
          >
            Re-evaluate
          </Button>
          <Button 
            variant="ghost" 
            onClick={onClose} 
            className="text-xs !px-3 !py-1.5 text-grid hover:text-forest"
          >
            Close
          </Button>
        </div>
      </div>

      {/* Prominent Production Sending Blocked Warning */}
      <div className="p-4 bg-coral/10 border-2 border-coral/40 space-y-2 text-xs font-mono">
        <div className="flex items-center gap-2 text-coral font-bold text-sm">
          <span>⛔</span>
          <span>PRODUCTION AUTOMATED SENDING IS CURRENTLY BLOCKED</span>
        </div>
        <p className="text-grid text-[11px] leading-relaxed">
          This evaluation engine executed purely in-memory. Zero WhatsApp messages or SMS notifications were transmitted, and zero database mutations occurred.
        </p>
        <div className="mt-2 space-y-1">
          <span className="font-bold text-coral text-[10px] uppercase block">Identified Dispatch Blockers:</span>
          <ul className="list-disc list-inside space-y-0.5 text-grid">
            {productionBlockers.map((blocker, idx) => (
              <li key={idx}>{blocker}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 border border-hairline bg-paper/60 space-y-1">
          <span className="font-mono text-[10px] uppercase text-grid block">Qualifying Candidates</span>
          <span className="font-display text-3xl text-forest">{overallSummary.totalQualifyingCandidates}</span>
          <span className="font-mono text-[10px] text-grid block">Across all 4 reminder types</span>
        </div>

        <div className="p-4 border border-forest/30 bg-forest/5 space-y-1">
          <span className="font-mono text-[10px] uppercase text-forest font-semibold block">Eligible (Evaluated)</span>
          <span className="font-display text-3xl text-forest">{overallSummary.totalEligible}</span>
          <span className="font-mono text-[10px] text-forest/70 block">Consent & data complete</span>
        </div>

        <div className="p-4 border border-coral/30 bg-coral/5 space-y-1">
          <span className="font-mono text-[10px] uppercase text-coral font-semibold block">Blocked by Safeguards</span>
          <span className="font-display text-3xl text-coral">{overallSummary.totalBlocked}</span>
          <span className="font-mono text-[10px] text-coral/70 block">Consent / pref / dues gaps</span>
        </div>

        <div className="p-4 border border-gold/30 bg-gold/10 space-y-1">
          <span className="font-mono text-[10px] uppercase text-gold font-semibold block">Duplicate Risks</span>
          <span className="font-display text-3xl text-gold">{overallSummary.totalPossibleDuplicates}</span>
          <span className="font-mono text-[10px] text-gold/80 block">Prior sends detected</span>
        </div>
      </div>

      {/* Four Reminder Cards */}
      <div className="space-y-6">
        {renderReminderCard(reminders.sevenDay)}
        {renderReminderCard(reminders.threeDay)}
        {renderReminderCard(reminders.expired)}
        {renderReminderCard(reminders.pendingDues)}
      </div>

      {/* Footer Notice */}
      <div className="border-t border-hairline pt-4 flex flex-col sm:flex-row items-center justify-between text-[11px] font-mono text-grid gap-2">
        <span>Target calendar dates evaluated against gym timezone: <strong>{timezone}</strong> (Today: {today})</span>
        <span>WHATSAPP_LIVE_SEND_ENABLED defaults to disabled</span>
      </div>
    </div>
  );
};
