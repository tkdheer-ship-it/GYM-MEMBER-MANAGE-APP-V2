import React from 'react';
import { HealthInsights, PaymentModeBreakdown } from '../../types/analytics';
import { formatCurrency } from '../../utils/formatUtils';
import { HeartPulse, CreditCard } from 'lucide-react';

interface GymHealthSectionProps {
  insights: HealthInsights;
  paymentModes: PaymentModeBreakdown[];
}

export const GymHealthSection: React.FC<GymHealthSectionProps> = ({
  insights,
  paymentModes
}) => {
  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      <div className="mb-3.5">
        <div className="flex items-center gap-1.5 mb-0.5">
          <HeartPulse size={14} className="text-forest shrink-0" />
          <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
            GYM HEALTH & PAYMENT MODES
          </h3>
        </div>
        <p className="font-body text-xs text-grid/80">
          Core vitality indicators and collection mode distribution.
        </p>
      </div>

      {/* Vital Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-4 font-mono">
        <div className="p-2.5 bg-paper border border-hairline">
          <span className="text-[10px] text-grid/70 uppercase tracking-wider block">
            Renewal Rate
          </span>
          <span className="font-display text-lg font-bold text-forest">
            {insights.renewalRate}%
          </span>
        </div>

        <div className="p-2.5 bg-paper border border-hairline">
          <span className="text-[10px] text-grid/70 uppercase tracking-wider block">
            Churn Rate
          </span>
          <span className="font-display text-lg font-bold text-forest">
            {insights.churnRate}%
          </span>
        </div>

        <div className="p-2.5 bg-paper border border-hairline">
          <span className="text-[10px] text-grid/70 uppercase tracking-wider block">
            Avg Rev / Member
          </span>
          <span className="font-display text-lg font-bold text-forest">
            {formatCurrency(insights.avgRevenuePerMember)}
          </span>
        </div>

        <div className="p-2.5 bg-paper border border-hairline">
          <span className="text-[10px] text-grid/70 uppercase tracking-wider block">
            Top Mode
          </span>
          <span className="font-display text-lg font-bold text-forest truncate block">
            {insights.topCollectionMode}
          </span>
        </div>

        <div className="p-2.5 bg-paper border border-hairline col-span-2 sm:col-span-2">
          <span className="text-[10px] text-grid/70 uppercase tracking-wider block">
            Active Members Today
          </span>
          <span className="font-display text-lg font-bold text-forest">
            {insights.activeMembersCount} active
          </span>
        </div>
      </div>

      {/* Payment Modes Breakdown */}
      <div className="border-t border-hairline pt-3 mt-auto">
        <div className="flex items-center gap-1.5 mb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-forest">
          <CreditCard size={12} className="shrink-0" />
          <span>Payment Mode Distribution</span>
        </div>

        {paymentModes.length === 0 ? (
          <div className="py-2 text-center text-xs font-mono text-grid/60">
            No payments recorded in this period
          </div>
        ) : (
          <div className="space-y-2 font-mono text-xs">
            {paymentModes.map((item) => (
              <div key={item.mode} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-forest">{item.mode}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-forest">{formatCurrency(item.amount)}</span>
                    <span className="text-grid/60 w-10 text-right">{item.percentage}%</span>
                  </div>
                </div>
                <div className="w-full h-1.5 bg-forest/5 border border-hairline rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-forest"
                    style={{ width: `${Math.max(1, item.percentage)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
