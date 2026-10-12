import React from 'react';
import { AnalyticsKpis } from '../../types/analytics';
import { formatCurrency } from '../../utils/formatUtils';
import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';

interface PeriodComparisonSectionProps {
  kpis: AnalyticsKpis;
  periodKey: string;
}

export const PeriodComparisonSection: React.FC<PeriodComparisonSectionProps> = ({
  kpis,
  periodKey
}) => {
  const title =
    periodKey === 'this-month'
      ? 'THIS MONTH VS PREVIOUS MONTH'
      : periodKey === 'last-month'
      ? 'LAST MONTH VS PREVIOUS MONTH'
      : 'SELECTED PERIOD VS PREVIOUS PERIOD';

  const rows = [
    {
      label: 'TOTAL REVENUE',
      prevFormatted: formatCurrency(kpis.revenue.previous),
      currFormatted: formatCurrency(kpis.revenue.current),
      comparison: kpis.revenue,
      invertSemantics: false
    },
    {
      label: 'NEW MEMBERS',
      prevFormatted: String(kpis.newMembers.previous),
      currFormatted: String(kpis.newMembers.current),
      comparison: kpis.newMembers,
      invertSemantics: false
    },
    {
      label: 'RENEWALS',
      prevFormatted: String(kpis.renewals.previous),
      currFormatted: String(kpis.renewals.current),
      comparison: kpis.renewals,
      invertSemantics: false
    },
    {
      label: 'EXPIRED W/O RENEWAL',
      prevFormatted: String(kpis.expiredWithoutRenewal.previous),
      currFormatted: String(kpis.expiredWithoutRenewal.current),
      comparison: kpis.expiredWithoutRenewal,
      invertSemantics: true // Decrease is good, increase is bad
    }
  ];

  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      <div className="mb-3">
        <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
          {title}
        </h3>
        <p className="font-body text-xs text-grid/80 mt-0.5">
          Side-by-side growth differential across core operational metrics.
        </p>
      </div>

      <div className="divide-y divide-hairline border border-hairline my-auto">
        {rows.map((row) => {
          const { diff, percentage, direction } = row.comparison;
          const isNeutral = direction === 'neutral' || diff === 0;
          const isGood = row.invertSemantics ? direction === 'down' : direction === 'up';
          const textColor = isNeutral
            ? 'text-grid/80'
            : isGood
            ? 'text-emerald-700'
            : 'text-coral';
          const Icon = isNeutral ? Minus : direction === 'up' ? ArrowUpRight : ArrowDownRight;
          const arrowSymbol = isNeutral ? '' : direction === 'up' ? '↑' : '↓';

          return (
            <div key={row.label} className="p-3 bg-paper flex items-center justify-between gap-3 text-xs font-mono">
              <div className="min-w-0">
                <span className="font-bold text-forest uppercase tracking-wider block">
                  {row.label}
                </span>
                <span className="text-[11px] text-grid/70 mt-0.5 block">
                  Prev: {row.prevFormatted} → Curr: {row.currFormatted}
                </span>
              </div>
              <div className="text-right shrink-0">
                <span className={`inline-flex items-center gap-1 font-bold ${textColor}`}>
                  <Icon size={13} className="shrink-0" />
                  <span>
                    {arrowSymbol} {Math.abs(percentage)}%
                  </span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
