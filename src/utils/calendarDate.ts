/** Return a YYYY-MM-DD calendar date in the supplied IANA timezone. */
export function calendarDateInZone(now: Date, timeZone: string): string {
  if (!Number.isFinite(now.getTime())) throw new RangeError('Invalid date');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value;
  const year = value('year');
  const month = value('month');
  const day = value('day');
  if (!year || !month || !day) throw new RangeError('Unable to calculate calendar date');
  return `${year}-${month}-${day}`;
}

export const BUSINESS_TIME_ZONE = 'Asia/Kolkata';

export function calendarMonthKeyInZone(now: Date, timeZone: string): string {
  return calendarDateInZone(now, timeZone).slice(0, 7);
}
