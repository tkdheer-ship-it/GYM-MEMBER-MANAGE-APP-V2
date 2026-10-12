import React from 'react';

export interface Column<T> {
  key: string;
  header: string;
  render: (item: T) => React.ReactNode;
  className?: string;
  headerClassName?: string;
}

export interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  onRowClick?: (item: T) => void;
  emptyMessage?: string;
  tableClassName?: string;
  containerClassName?: string;
  // Kept for backward-compatibility if any caller passes these props, ignored
  mobileColumnScreens?: any;
  mobileScreenLabels?: any;
  disableMobileScreens?: any;
}

export function Table<T extends { id: string }>({ 
  columns, 
  data, 
  onRowClick,
  emptyMessage = 'No records found.',
  tableClassName = '',
  containerClassName = ''
}: TableProps<T>) {
  return (
    <div className={`w-full overflow-x-auto border border-hairline bg-paper ${containerClassName}`}>
      <table className={`w-full text-left border-collapse ${tableClassName}`}>
        <thead>
          <tr className="border-b border-hairline bg-paper">
            {columns.map((col) => (
              <th 
                key={col.key} 
                className={`py-2 px-1.5 sm:py-2.5 sm:px-2 md:py-3 md:px-2.5 lg:px-3.5 xl:py-3.5 xl:px-6 font-mono text-[9px] sm:text-[9.5px] md:text-[10px] uppercase tracking-wider xl:tracking-widest text-grid font-normal whitespace-nowrap ${col.headerClassName || ''}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="bg-paper">
          {data.map((item) => (
            <tr 
              key={item.id} 
              className={`border-b border-hairline last:border-0 transition-colors ${onRowClick ? 'cursor-pointer hover:bg-forest/5' : ''}`}
              onClick={() => onRowClick && onRowClick(item)}
            >
              {columns.map((col) => (
                <td 
                  key={col.key} 
                  className={`py-2 px-1.5 sm:py-2.5 sm:px-2 md:py-3 md:px-2.5 lg:px-3.5 xl:py-3.5 xl:px-6 font-body text-xs xl:text-sm text-forest align-middle ${col.className || ''}`}
                >
                  {col.render(item)}
                </td>
              ))}
            </tr>
          ))}
          {data.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-8 text-center font-body text-forest/50 text-xs sm:text-sm">
                {emptyMessage}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
