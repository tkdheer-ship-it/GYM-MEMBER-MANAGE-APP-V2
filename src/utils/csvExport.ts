import { Payment } from '../types';
import { getLocalTodayString } from './dateUtils';

/**
 * Sanitizes and escapes a CSV cell to prevent formula injection (CWE-1236)
 * and safely handle special characters like quotes, commas, and newlines.
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '""';
  }

  let str = String(value);

  // Prevent formula injection: prefix with single quote if starting with =, +, -, @
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }

  // Escape internal double quotes by doubling them
  const escaped = str.replace(/"/g, '""');

  return `"${escaped}"`;
}

/**
 * Determines filename for payment export:
 * - payments-{fromDate}-to-{toDate}.csv if both fromDate and toDate are set
 * - payments-{todayLocal}.csv fallback
 */
export function getPaymentExportFilename(fromDate?: string, toDate?: string): string {
  if (fromDate && toDate) {
    return `payments-${fromDate}-to-${toDate}.csv`;
  }
  const todayLocal = getLocalTodayString();
  return `payments-${todayLocal}.csv`;
}

/**
 * Generates and triggers download of filtered payments as a safe, UTF-8 CSV.
 */
export function exportFilteredPaymentsToCsv(
  payments: Payment[],
  fromDate?: string,
  toDate?: string
): void {
  if (payments.length === 0) {
    return;
  }

  const headers = [
    'Receipt No',
    'Payment Date',
    'Member Name',
    'Phone',
    'Amount',
    'Mode',
    'Status'
  ];

  const rows = payments.map((p) => {
    const receiptNo = p.id ? `RCP-${p.id.slice(-8).toUpperCase()}` : 'RCP-UNKNOWN';
    const date = (p.date || '').split('T')[0];
    const memberName = p.member?.name || 'Unknown';
    const phone = p.member?.phone || 'N/A';
    const amount = Number.isFinite(p.amount) ? p.amount : 0;
    const mode = p.mode || '';
    const status = p.status || '';

    return [
      sanitizeCsvCell(receiptNo),
      sanitizeCsvCell(date),
      sanitizeCsvCell(memberName),
      sanitizeCsvCell(phone),
      amount.toString(), // numeric rupee value only without quotes or currency symbols
      sanitizeCsvCell(mode),
      sanitizeCsvCell(status)
    ].join(',');
  });

  const headerRow = headers.map(h => `"${h}"`).join(',');
  const csvContent = [headerRow, ...rows].join('\r\n');

  // Add UTF-8 BOM so non-English / Hindi characters display correctly in Excel
  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
  const filename = getPaymentExportFilename(fromDate, toDate);

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
