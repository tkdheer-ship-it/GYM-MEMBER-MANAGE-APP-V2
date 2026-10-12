import React from 'react';

export interface LoadMoreButtonProps {
  currentCount: number;
  totalCount: number;
  onLoadMore: () => void;
  step?: number;
  className?: string;
  itemLabel?: string;
  isLoading?: boolean;
}

export const LoadMoreButton: React.FC<LoadMoreButtonProps> = ({
  currentCount,
  totalCount,
  onLoadMore,
  step,
  className = '',
  itemLabel = 'items',
  isLoading = false,
}) => {
  if (totalCount === 0) return null;

  const hasMore = currentCount < totalCount;
  const remaining = Math.max(0, totalCount - currentCount);
  const nextIncrement = step ? Math.min(step, remaining) : remaining;

  return (
    <div className={`py-4 flex flex-col items-center justify-center gap-2 bg-paper ${className}`}>
      {hasMore ? (
        <>
          <button
            type="button"
            disabled={isLoading}
            onClick={onLoadMore}
            className={`min-h-[42px] px-6 py-2.5 font-mono text-xs uppercase tracking-wider text-forest border border-forest/40 bg-paper hover:bg-forest hover:text-paper transition-colors font-medium active:scale-95 cursor-pointer shadow-xs ${
              isLoading ? 'opacity-70 cursor-wait' : ''
            }`}
          >
            {isLoading
              ? 'LOADING MORE...'
              : `LOAD MORE ${step && remaining > 0 ? `(+${nextIncrement} OF ${remaining} REMAINING)` : ''}`}
          </button>
          <span className="font-mono text-[11px] text-grid">
            Showing <strong className="text-forest font-semibold">{Math.min(currentCount, totalCount)}</strong> of{' '}
            <strong className="text-forest font-semibold">{totalCount}</strong> {itemLabel}
          </span>
        </>
      ) : (
        <span className="font-mono text-[11px] text-grid py-2">
          Showing all <strong className="text-forest font-semibold">{totalCount}</strong> {itemLabel}
        </span>
      )}
    </div>
  );
};
