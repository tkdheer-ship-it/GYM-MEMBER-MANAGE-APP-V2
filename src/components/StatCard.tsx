import React from 'react';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: React.ReactNode;
  highlight?: boolean;
  action?: React.ReactNode;
}

export const StatCard: React.FC<StatCardProps> = ({ title, value, subtitle, highlight, action }) => {
  return (
    <div className={`p-3.5 sm:p-5 lg:p-6 border flex flex-col justify-between min-w-0 min-h-[92px] sm:min-h-[104px] ${
      highlight ? 'border-forest bg-forest text-paper' : 'border-hairline bg-paper text-forest'
    }`}>
      <div className="min-w-0">
        <h3 className={`font-mono text-[10px] uppercase tracking-widest mb-1.5 sm:mb-2 truncate ${
          highlight ? 'text-paper/70' : 'text-grid'
        }`}>
          {title}
        </h3>
        <div className={`font-display text-[28px] sm:text-3xl lg:text-4xl tabular-nums font-bold leading-tight truncate ${
          highlight ? 'text-paper' : 'text-forest'
        }`}>
          {value}
        </div>
        {subtitle && (
          <div className={`font-body text-xs mt-1.5 break-words ${
            highlight ? 'text-paper/80' : 'text-forest/70'
          }`}>
            {subtitle}
          </div>
        )}
      </div>
      {action && (
        <div className={`mt-3 pt-2 border-t ${
          highlight ? 'border-paper/20' : 'border-hairline'
        }`}>
          {action}
        </div>
      )}
    </div>
  );
};
