import { formatShortDate } from '../shortDate';

describe('formatShortDate', () => {
  const now = new Date(2026, 11, 29);

  it('drops the year for nearby dates, even across New Year', () => {
    expect(formatShortDate('2026-12-02', now)).toMatch(/^2 Dec\w*$/);
    expect(formatShortDate('2027-01-25', now)).toMatch(/^25 Jan$/);
  });

  it('keeps the year when the date is far away', () => {
    expect(formatShortDate('2025-12-02', now)).toContain('2025');
  });

  it('returns unreadable values untouched', () => {
    expect(formatShortDate('soon', now)).toBe('soon');
  });
});
