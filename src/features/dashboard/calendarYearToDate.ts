import { reportToday, type ReportFilters } from '@ledgercraft/contracts';

/** Calendar year-to-date in an IANA timezone. The end day is not taken from `Date.toISOString()`. */
export function calendarYearToDate(now: Date, timeZone: string): ReportFilters {
  const to = reportToday(now, timeZone);
  return { from: `${to.slice(0, 4)}-01-01`, to, comparison: 'previous_period' };
}
