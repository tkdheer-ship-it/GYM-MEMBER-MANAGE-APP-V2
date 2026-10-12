import React from 'react';
import { AnalyticsKpis as AnalyticsKpisType } from '../../types/analytics';
import { formatCurrency } from '../../utils/formatUtils';
import { ArrowUpRight, ArrowDownRight, Minus, AlertCircle } from 'lucide-react';

interface AnalyticsKpisProps {
  kpis: AnalyticsKpisType;
}

export const AnalyticsKpis: React.FC<AnalyticsKpisProps> = ({ kpis }) => {
  const renderComparisonBadge = (
    comparison: { diff: number; percentage: number; direction: 'up' | 'down' | 'neutral' },
    invertSemantics = false
  ) => {
    const { diff, percentage, direction } = comparison;
    if (direction === 'neutral' || diff === 0) {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-grid/80">
          <Minus size={12} />
          <span>0%</span>
        </span>
      );
    }

    // Normal: up = good (emerald), down = bad (coral)
    // Inverted: up = bad (coral), down = good (emerald)
    const isGood = invertSemantics ? direction === 'down' : direction === 'up';
    const textColor = isGood ? 'text-emerald-700' : 'text-coral';
    const Icon = direction === 'up' ? ArrowUpRight : ArrowDownRight;
    const arrowSymbol = direction === 'up' ? '↑' : '↓';

    return (
      <span className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${textColor}`}>
        <Icon size={13} className="shrink-0" />
        <span>
          {arrowSymbol} {Math.abs(percentage)}%
        </span>
      </span>
    );
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4">
      {/* 1. TOTAL REVENUE */}
      <div className="p-4 sm:p-5 border border-hairline bg-paper flex flex-col justify-between min-w-0">
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-1.5 truncate">
            TOTAL REVENUE
          </h3>
          <div className="font-display text-2xl sm:text-3xl lg:text-[28px] xl:text-3xl tabular-nums font-bold text-forest leading-tight truncate">
            {formatCurrency(kpis.revenue.current)}
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-grid/70 truncate">
            Prev: {formatCurrency(kpis.revenue.previous)}
          </span>
          {renderComparisonBadge(kpis.revenue)}
        </div>
      </div>

      {/* 2. NEW MEMBERS */}
      <div className="p-4 sm:p-5 border border-hairline bg-paper flex flex-col justify-between min-w-0">
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-1.5 truncate">
            NEW MEMBERS
          </h3>
          <div className="font-display text-2xl sm:text-3xl lg:text-[28px] xl:text-3xl tabular-nums font-bold text-forest leading-tight truncate">
            {kpis.newMembers.current}
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-grid/70 truncate">
            Prev: {kpis.newMembers.previous}
          </span>
          {renderComparisonBadge(kpis.newMembers)}
        </div>
      </div>

      {/* 3. RENEWALS */}
      <div className="p-4 sm:p-5 border border-hairline bg-paper flex flex-col justify-between min-w-0">
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-1.5 truncate">
            RENEWALS
          </h3>
          <div className="font-display text-2xl sm:text-3xl lg:text-[28px] xl:text-3xl tabular-nums font-bold text-forest leading-tight truncate">
            {kpis.renewals.current}
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-grid/70 truncate">
            Prev: {kpis.renewals.previous}
          </span>
          {renderComparisonBadge(kpis.renewals)}
        </div>
      </div>

      {/* 4. EXPIRED WITHOUT RENEWAL (Inverted semantics: down is GOOD, up is BAD) */}
      <div className="p-4 sm:p-5 border border-hairline bg-paper flex flex-col justify-between min-w-0">
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid mb-1.5 truncate" title="Expired without renewing">
            EXPIRED W/O RENEWAL
          </h3>
          <div className="font-display text-2xl sm:text-3xl lg:text-[28px] xl:text-3xl tabular-nums font-bold text-forest leading-tight truncate">
            {kpis.expiredWithoutRenewal.current}
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-grid/70 truncate">
            Prev: {kpis.expiredWithoutRenewal.previous}
          </span>
          {renderComparisonBadge(kpis.expiredWithoutRenewal, true)}
        </div>
      </div>

      {/* 5. CURRENT OUTSTANDING DUES (No fake percentage) */}
      <div className="p-4 sm:p-5 border border-hairline bg-paper flex flex-col justify-between min-w-0 sm:col-span-2 lg:col-span-1">
        <div>
          <div className="flex items-center justify-between gap-1 mb-1.5">
            <h3 className="font-mono text-[10px] uppercase tracking-widest text-grid truncate">
              CURRENT OUTSTANDING
            </h3>
            <span className="font-mono text-[9px] uppercase tracking-wider text-forest/70 font-semibold px-1 py-0.2 bg-forest/5 border border-forest/10">
              CURRENT
            </span>
          </div>
          <div className="font-display text-2xl sm:text-3xl lg:text-[28px] xl:text-3xl tabular-nums font-bold text-forest leading-tight truncate">
            {formatCurrency(kpis.pendingDues.total)}
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-1 text-[11px] font-mono">
          <span className="text-coral truncate" title={`Overdue: ${formatCurrency(kpis.pendingDues.overdue)}`}>
            Overdue: {formatCurrency(kpis.pendingDues.overdue)}
          </span>
          <span className="text-grid/40">·</span>
          <span className="text-grid/80 truncate" title={`Upcoming: ${formatCurrency(kpis.pendingDues.upcoming)}`}>
            Upc: {formatCurrency(kpis.pendingDues.upcoming)}
          </span>
        </div>
      </div>
    </div>
  );
};
