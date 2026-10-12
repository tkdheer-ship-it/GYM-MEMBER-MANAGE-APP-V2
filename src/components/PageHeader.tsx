import React from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, action }) => {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 mb-5 sm:mb-6 xl:mb-8">
      <div className="min-w-0">
        <h1 className="font-display text-[28px] sm:text-3xl md:text-3xl lg:text-3xl xl:text-5xl tracking-tight leading-none text-forest mb-1.5 uppercase break-words">
          {title}
        </h1>
        {description && <p className="font-body text-xs sm:text-sm text-forest/70">{description}</p>}
      </div>
      {action && <div className="w-full sm:w-auto shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
};
