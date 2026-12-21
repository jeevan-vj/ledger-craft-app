import { describe, expect, it } from 'vitest';
import { resolveRelativeDate } from './assistant.dates';

// Monday 9 November 2026 in Auckland.
const now = new Date('2026-11-09T01:00:00.000Z');

describe('assistant relative due dates', () => {
  it('reads a number of days from today in the business timezone', () => {
    expect(resolveRelativeDate('in 7 days', now, 'Pacific/Auckland')).toBe('2026-11-16');
    expect(resolveRelativeDate('In 14 days', now, 'Pacific/Auckland')).toBe('2026-11-23');
    expect(resolveRelativeDate('1 day', now, 'Pacific/Auckland')).toBe('2026-11-10');
  });

  it('keeps ISO dates and weekdays, and refuses anything else', () => {
    expect(resolveRelativeDate('2026-12-01', now, 'Pacific/Auckland')).toBe('2026-12-01');
    expect(resolveRelativeDate('Friday', now, 'Pacific/Auckland')).toBe('2026-11-13');
    expect(resolveRelativeDate('in a while', now, 'Pacific/Auckland')).toBeNull();
    expect(resolveRelativeDate('in 1000 days', now, 'Pacific/Auckland')).toBeNull();
  });
});
