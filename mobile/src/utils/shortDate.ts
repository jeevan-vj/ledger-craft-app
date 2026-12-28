const NEARBY_DAYS = 180;

/** "2 Dec" for dates within about six months, otherwise "2 Dec 2025". Narrow list rows cannot fit the year every time. */
export function formatShortDate(value: string, now = new Date()): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  const nearby = Math.abs(date.getTime() - now.getTime()) < NEARBY_DAYS * 86_400_000;
  return date.toLocaleDateString('en-NZ', {
    day: 'numeric',
    month: 'short',
    ...(nearby ? {} : { year: 'numeric' as const }),
  });
}
