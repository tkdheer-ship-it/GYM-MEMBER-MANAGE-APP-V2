import React from 'react';
import { DuesSummary, RecentSettlementItem } from '../../types/analytics';
import { formatCurrency } from '../../utils/formatUtils';
import { formatDisplayDate } from '../../utils/dateUtils';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';

interface DuesHealthSectionProps {
  summary: DuesSummary;
  recentSettlements: RecentSettlementItem[];
}

export const DuesHealthSection: React.FC<DuesHealthSectionProps> = ({
  summary,
  recentSettlements
}) => {
  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      <div className="mb-3.5">
        <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
          DUES HEALTH
        </h3>
        <p className="font-body text-xs text-grid/80 mt-0.5">
          Outstanding liabilities vs collections settled in period.
        </p>
      </div>

      {/* Grid of Key Dues Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 mb-4">
        {/* Total Outstanding */}
        <div className="p-3 bg-forest/5 border border-hairline">
          <div className="font-mono text-[10px] text-grid/80 uppercase tracking-wider mb-1 flex items-center justify-between">
            <span>Outstanding</span>
            <span className="text-[9px] bg-forest/10 px-1 font-semibold">Live</span>
          </div>
          <div className="font-display text-lg sm:text-xl font-bold text-forest tabular-nums">
            {formatCurrency(summary.totalPending)}
          </div>
        </div>

        {/* Overdue */}
        <div className="p-3 bg-coral/10 border border-coral/20">
          <div className="font-mono text-[10px] text-coral uppercase tracking-wider mb-1 flex items-center gap-1 font-semibold">
            <AlertTriangle size={11} className="shrink-0" />
            <span>Overdue</span>
          </div>
          <div className="font-display text-lg sm:text-xl font-bold text-coral tabular-nums">
            {formatCurrency(summary.overdue)}
          </div>
        </div>

        {/* Upcoming */}
        <div className="p-3 bg-paper border border-hairline">
          <div className="font-mono text-[10px] text-grid/80 uppercase tracking-wider mb-1 flex items-center gap-1">
            <Clock size={11} className="shrink-0 text-grid/60" />
            <span>Upcoming</span>
          </div>
          <div className="font-display text-lg sm:text-xl font-bold text-forest tabular-nums">
            {formatCurrency(summary.upcoming)}
          </div>
        </div>

        {/* Collected in Period */}
        <div className="p-3 bg-paper border border-hairline">
          <div className="font-mono text-[10px] text-grid/80 uppercase tracking-wider mb-1">
            Collected (Period)
          </div>
          <div className="font-display text-lg sm:text-xl font-bold text-emerald-800 tabular-nums">
            {formatCurrency(summary.collectedInPeriod)}
          </div>
        </div>

        {/* Collection Efficiency */}
        <div className="p-3 bg-paper border border-hairline col-span-2 sm:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <span className="font-mono text-[10px] text-grid/80 uppercase tracking-wider">
              Efficiency: {summary.collectionEfficiency}%
            </span>
            <span className="font-mono text-[10px] text-forest font-semibold">
              {summary.settlementCount} {summary.settlementCount === 1 ? 'settlement' : 'settlements'}
            </span>
          </div>
          <div className="w-full h-2 bg-forest/5 border border-hairline rounded-sm overflow-hidden">
            <div
              className="h-full bg-emerald-700 transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, summary.collectionEfficiency))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Recent Dues Settlements (Max 5) */}
      <div className="border-t border-hairline pt-3 mt-1">
        <div className="flex items-center justify-between mb-2">
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-forest">
            Recent Dues Settlements
          </span>
          <span className="font-mono text-[10px] text-grid/60">Period settlements</span>
        </div>

        {recentSettlements.length === 0 ? (
          <div className="py-4 text-center text-xs font-mono text-grid/60 border border-dashed border-hairline">
            NO DUES SETTLEMENTS IN THIS PERIOD
          </div>
        ) : (
          <div className="divide-y divide-hairline border border-hairline bg-paper">
            {recentSettlements.map((item) => (
              <div
                key={item.id}
                className="p-2 sm:px-3 flex items-center justify-between gap-2 text-xs font-mono"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-forest truncate">{item.memberName}</div>
                  <div className="text-[10px] text-grid/70 flex items-center gap-1.5 mt-0.5">
                    <span>{item.planName}</span>
                    <span>·</span>
                    <span>{formatDisplayDate(item.date)}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-bold text-emerald-800">{formatCurrency(item.amount)}</div>
                  <div className="text-[10px] text-grid/60 uppercase">{item.mode}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
