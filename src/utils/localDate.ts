/**
 * The calendar day (YYYY-MM-DD) in the user's own time zone. `toISOString()` gives the UTC day,
 * which in New Zealand is yesterday until noon (1 pm in summer), and always the day before for
 * a date built at local midnight.
 */
export function localIsoDate(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
