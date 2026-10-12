import React from 'react';

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  totalItems?: number;
  pageSize?: number;
  className?: string;
}

function getFullPageNumbers(current: number, total: number): (number | '...')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, '...', total];
  }
  if (current >= total - 3) {
    return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
  }
  return [1, '...', current - 1, current, current + 1, '...', total];
}

function getCompactPageNumbers(current: number, total: number): (number | '...')[] {
  if (total <= 5) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 2) {
    return [1, 2, 3, '...', total];
  }
  if (current >= total - 1) {
    return [1, '...', total - 2, total - 1, total];
  }
  return [1, '...', current, '...', total];
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  onPageChange,
  totalItems,
  pageSize = 25,
  className = '',
}) => {
  if (totalPages <= 1 && (!totalItems || totalItems <= pageSize)) {
    return null;
  }

  const fullPages = getFullPageNumbers(currentPage, totalPages);
  const compactPages = getCompactPageNumbers(currentPage, totalPages);

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = totalItems ? Math.min(currentPage * pageSize, totalItems) : currentPage * pageSize;

  const renderPageButtons = (pages: (number | '...')[], keyPrefix: string) => {
    return pages.map((page, index) => {
      if (page === '...') {
        return (
          <span
            key={`${keyPrefix}-ellipsis-${index}`}
            className="px-1.5 h-9 flex items-center justify-center font-mono text-xs text-grid select-none"
          >
            ...
          </span>
        );
      }
      const isActive = page === currentPage;
      return (
        <button
          key={`${keyPrefix}-page-${page}`}
          type="button"
          onClick={() => onPageChange(page)}
          className={`min-w-[34px] sm:min-w-[38px] h-9 px-2 font-mono text-xs transition-colors flex items-center justify-center cursor-pointer border ${
            isActive
              ? 'bg-forest text-paper border-forest font-bold shadow-xs'
              : 'bg-paper text-forest border-hairline hover:bg-forest/5 hover:border-forest/40'
          }`}
          aria-current={isActive ? 'page' : undefined}
          aria-label={`Page ${page}`}
        >
          {page}
        </button>
      );
    });
  };

  return (
    <div
      className={`pt-4 pb-2 flex flex-col sm:flex-row items-center justify-between gap-3 bg-paper ${className}`}
    >
      {/* Information label */}
      <div className="font-mono text-[11px] sm:text-xs text-grid">
        {totalItems !== undefined ? (
          <span>
            Showing <strong className="text-forest font-semibold">{startItem}</strong> to{' '}
            <strong className="text-forest font-semibold">{endItem}</strong> of{' '}
            <strong className="text-forest font-semibold">{totalItems}</strong>
          </span>
        ) : (
          <span>
            Page <strong className="text-forest font-semibold">{currentPage}</strong> of{' '}
            <strong className="text-forest font-semibold">{totalPages}</strong>
          </span>
        )}
      </div>

      {/* Pagination controls */}
      <div className="flex items-center gap-1.5">
        {/* PREV */}
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
          className="min-h-[36px] px-3 font-mono text-xs uppercase tracking-wider border font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:border-hairline disabled:text-grid bg-paper text-forest border-forest/40 hover:bg-forest hover:text-paper cursor-pointer active:scale-95"
          aria-label="Previous page"
        >
          PREV
        </button>

        {/* Desktop / Tablet Number List */}
        <div className="hidden sm:flex items-center gap-1">
          {renderPageButtons(fullPages, 'full')}
        </div>

        {/* Small screens Compact Number List */}
        <div className="flex sm:hidden items-center gap-1">
          {renderPageButtons(compactPages, 'compact')}
        </div>

        {/* NEXT */}
        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          className="min-h-[36px] px-3 font-mono text-xs uppercase tracking-wider border font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:border-hairline disabled:text-grid bg-paper text-forest border-forest/40 hover:bg-forest hover:text-paper cursor-pointer active:scale-95"
          aria-label="Next page"
        >
          NEXT
        </button>
      </div>
    </div>
  );
};
