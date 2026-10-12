import React from 'react';
import { PlanPerformanceItem } from '../../types/analytics';
import { formatCurrency } from '../../utils/formatUtils';

interface PlanPerformanceChartProps {
  data: PlanPerformanceItem[];
}

export const PlanPerformanceChart: React.FC<PlanPerformanceChartProps> = ({ data }) => {
  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      <div className="mb-3">
        <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
          PLAN PERFORMANCE
        </h3>
        <p className="font-body text-xs text-grid/80 mt-0.5">
          Revenue contribution & active members by membership plan.
        </p>
      </div>

      {data.length === 0 ? (
        <div className="py-8 text-center text-xs font-mono text-grid/70 border border-dashed border-hairline my-auto">
          No plan collections recorded for this period
        </div>
      ) : (
        <div className="space-y-3.5 my-auto">
          {data.map((item) => {
            const isLegacy = item.planName === 'Legacy / Unattributed';
            return (
              <div key={item.planName} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`font-semibold truncate ${isLegacy ? 'text-grid/80 italic' : 'text-forest'}`}>
                      {item.planName}
                    </span>
                    {isLegacy && (
                      <span className="text-[10px] text-coral/80 bg-coral/10 px-1 py-0.2 border border-coral/20 shrink-0 font-normal">
                        Pre-cycle
                      </span>
                    )}
                    {item.activeMembers > 0 && (
                      <span className="text-[10px] text-grid/60 shrink-0">
                        ({item.activeMembers} active)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-forest">
                      {formatCurrency(item.periodRevenue)}
                    </span>
                    <span className="text-grid/70 font-mono w-12 text-right">
                      {item.sharePercentage}%
                    </span>
                  </div>
                </div>

                {/* Horizontal Progress Bar */}
                <div className="w-full h-2 bg-forest/5 border border-hairline rounded-sm overflow-hidden flex">
                  <div
                    className={`h-full transition-all duration-500 ${
                      isLegacy ? 'bg-[#A1A19A]' : 'bg-forest'
                    }`}
                    style={{ width: `${Math.max(item.sharePercentage > 0 ? 1 : 0, item.sharePercentage)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
