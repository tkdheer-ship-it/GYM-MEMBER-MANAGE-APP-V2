import React from 'react';
import { Sparkles, ArrowRight } from 'lucide-react';

interface RecommendedActionsSectionProps {
  actions: string[];
}

export const RecommendedActionsSection: React.FC<RecommendedActionsSectionProps> = ({ actions }) => {
  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      <div className="mb-3.5">
        <div className="flex items-center gap-1.5 mb-0.5">
          <Sparkles size={14} className="text-forest shrink-0" />
          <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
            RECOMMENDED ACTIONS
          </h3>
        </div>
        <p className="font-body text-xs text-grid/80">
          Data-driven operational priorities derived from current gym activity.
        </p>
      </div>

      <div className="space-y-2.5 my-auto">
        {actions.length === 0 ? (
          <div className="py-6 px-4 text-center text-xs font-mono border border-dashed border-hairline space-y-1">
            <div className="font-semibold text-forest uppercase tracking-wider">
              NO RECOMMENDATIONS FOR THIS PERIOD
            </div>
            <div className="text-[11px] text-grid/70">
              Not enough activity data is available to generate recommendations.
            </div>
          </div>
        ) : (
          actions.map((action, idx) => (
            <div
              key={idx}
              className="p-3 bg-paper border border-hairline flex items-start gap-2.5 hover:border-forest/40 transition-colors"
            >
              <ArrowRight
                size={14}
                className="text-forest mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span className="font-mono text-xs text-forest font-medium leading-relaxed">
                {action}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
