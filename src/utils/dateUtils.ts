export type DueStatus = 'PAID' | 'OVERDUE' | 'PENDING';

/**
 * Returns today's local date as YYYY-MM-DD.
 * Does NOT use UTC toISOString() to avoid calendar date shift across timezones.
 */
export const getLocalTodayString = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Global authoritative date display formatter: DD/MM/YY
 * Examples:
 * - 01/10/26
 * - 02/10/26
 * - 30/09/26
 * - 01/01/27
 */
export const formatDisplayDate = (dateStr?: string | null): string => {
  if (!dateStr || dateStr.trim() === '' || dateStr === '—') return '—';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = match[1].slice(-2);
    const month = match[2];
    const day = match[3];
    return `${day}/${month}/${year}`;
  }
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = String(d.getFullYear()).slice(-2);
    return `${day}/${month}/${year}`;
  }
  return dateStr;
};

/**
 * Global message log date+time formatter: DD/MM/YY HH:MM AM/PM
 * Example: 02/10/26 06:24 PM
 */
export const formatDisplayDateTime = (dateStr?: string | null): string => {
  if (!dateStr || dateStr.trim() === '' || dateStr === '—') return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = String(d.getFullYear()).slice(-2);
  
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12; // hour '0' should be '12'
  const strHours = String(hours).padStart(2, '0');
  
  return `${day}/${month}/${year} ${strHours}:${minutes} ${ampm}`;
};

/**
 * Backward-compatible aliases mapped to the canonical DD/MM/YY format
 */
export const formatCompactDate = formatDisplayDate;
export const formatHumanDate = formatDisplayDate;

/**
 * Checks if a member's dues are overdue:
 * pending_dues > 0 AND due_date exists AND due_date < todayLocal
 */
export const isDueOverdue = (pendingDues: number, dueDate?: string | null): boolean => {
  if (pendingDues <= 0) return false;
  if (!dueDate || !dueDate.trim()) return false;
  return dueDate < getLocalTodayString();
};

/**
 * Determines due status:
 * - PAID: when pending_dues === 0
 * - OVERDUE: when pending_dues > 0 and due_date exists and due_date < today
 * - PENDING: when pending_dues > 0 but not overdue
 */
export const getDueStatus = (pendingDues: number, dueDate?: string | null): DueStatus => {
  if (pendingDues <= 0) {
    return 'PAID';
  }
  if (isDueOverdue(pendingDues, dueDate)) {
    return 'OVERDUE';
  }
  return 'PENDING';
};
