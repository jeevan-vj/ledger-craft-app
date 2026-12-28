import { localDateIn } from '../accounting/organisation-date';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

/** Add calendar days to a YYYY-MM-DD date. The UTC constructor is a calendar, not a zoned instant. */
export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function weekdayIndex(now: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(now).toLowerCase();
  const index = WEEKDAYS.indexOf(name as typeof WEEKDAYS[number]);
  if (index < 0) throw new Error('Invalid weekday');
  return index;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH_NAME = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY_THEN_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_NAME}(?:\\s+(\\d{4}))?$`);
const MONTH_THEN_DAY = new RegExp(`^${MONTH_NAME}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{4}))?$`);

/** YYYY-MM-DD for a real calendar day, or null for one like 31 February. Months are 1-12. */
function realDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && month >= 1 && month <= 12
    ? date.toISOString().slice(0, 10)
    : null;
}

/** The given day `months` ahead, held to that month's last day (31 January + 1 month is 28 February). */
function dayInMonth(isoDate: string, months: number, day: number): string {
  const [year, month] = isoDate.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** A day and month with no year: the next one, or the latest one when looking back. */
function nearestYear(today: string, month: number, day: number, past: boolean): string | null {
  const year = Number(today.slice(0, 4));
  const here = realDate(year, month, day);
  if (!here) return null;
  if (past) return here > today ? realDate(year - 1, month, day) : here;
  return here < today ? realDate(year + 1, month, day) : here;
}

/**
 * Resolve the everyday ways an owner says a date, in the business timezone: an ISO date, "Friday",
 * "tomorrow", "in 2 weeks", "20th of next month", "end of month", "20 Jan" or "20/1". Today counts.
 * Day/month order is New Zealand's. `past` looks back, for when something was bought or paid.
 */
export function resolveRelativeDate(input: string, now: Date, timeZone: string, options: { past?: boolean } = {}): string | null {
  const past = options.past === true;
  const today = localDateIn(now, timeZone);
  const text = input.trim().toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:on|by|due)\s+/, '').replace(/^the\s+/, '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return realDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  if (text === 'today' || text === 'now' || text === 'on receipt') return today;
  if (text === 'tomorrow') return addCalendarDays(today, 1);
  if (text === 'yesterday') return addCalendarDays(today, -1);

  const span = /^(?:in\s+)?(\d{1,3}|an?|one|two|three|four|six)\s+(day|week|fortnight|month)s?(\s+ago)?$/.exec(text);
  if (span) {
    const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, six: 6 };
    const amount = (words[span[1]] ?? Number(span[1])) * (span[3] ? -1 : 1);
    if (span[2] === 'month') return dayInMonth(today, amount, Number(today.slice(8)));
    return addCalendarDays(today, amount * (span[2] === 'week' ? 7 : span[2] === 'fortnight' ? 14 : 1));
  }
  if (text === 'next week') return addCalendarDays(today, 7);
  if (text === 'last week') return addCalendarDays(today, -7);
  if (text === 'next month') return dayInMonth(today, 1, Number(today.slice(8)));
  const end = /^(?:end of|month end)\s*(?:the |this )?(next )?(?:month)?$/.exec(text);
  if (end) return dayInMonth(today, end[1] ? 1 : 0, 31);

  const ofMonth = /^(\d{1,2})(?:st|nd|rd|th)(?:\s+(?:of\s+)?(?:(next|this|last)\s+month|the month))?$/.exec(text)
    ?? /^(\d{1,2})\s+(?:of\s+)?(next|this|last)\s+month$/.exec(text);
  if (ofMonth) {
    const day = Number(ofMonth[1]);
    if (day < 1 || day > 31) return null;
    if (ofMonth[2]) return dayInMonth(today, ofMonth[2] === 'next' ? 1 : ofMonth[2] === 'last' ? -1 : 0, day);
    const here = dayInMonth(today, 0, day);
    if (past) return here > today ? dayInMonth(today, -1, day) : here;
    return here < today ? dayInMonth(today, 1, day) : here;
  }

  const dayMonth = DAY_THEN_MONTH.exec(text);
  const monthDay = dayMonth ? null : MONTH_THEN_DAY.exec(text);
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(text);
  if (dayMonth || monthDay || slash) {
    const [day, month, year] = dayMonth
      ? [Number(dayMonth[1]), MONTHS.indexOf(dayMonth[2].slice(0, 3) as typeof MONTHS[number]) + 1, dayMonth[3]]
      : monthDay
        ? [Number(monthDay[2]), MONTHS.indexOf(monthDay[1].slice(0, 3) as typeof MONTHS[number]) + 1, monthDay[3]]
        : [Number(slash![1]), Number(slash![2]), slash![3]];
    if (!year) return nearestYear(today, month, day, past);
    return realDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  }

  const target = WEEKDAYS.indexOf(text.replace(/^(?:next|this|last)\s+/, '') as typeof WEEKDAYS[number]);
  if (target < 0) return null;
  const current = weekdayIndex(now, timeZone);
  if (text.startsWith('last ')) return addCalendarDays(today, -(((current - target + 6) % 7) + 1));
  if (past) return addCalendarDays(today, -((current - target + 7) % 7));
  return addCalendarDays(today, (target - current + 7) % 7);
}
