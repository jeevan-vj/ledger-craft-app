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

  it.each([
    ['today', '2026-11-09'], ['tomorrow', '2026-11-10'], ['in 2 weeks', '2026-11-23'], ['a fortnight', '2026-11-23'], ['next week', '2026-11-16'],
    ['20th of next month', '2026-12-20'], ['the 20th', '2026-11-20'], ['the 5th', '2026-12-05'], ['end of the month', '2026-11-30'], ['end of next month', '2026-12-31'],
    ['20 Jan', '2027-01-20'], ['January 20', '2027-01-20'], ['20 December 2026', '2026-12-20'], ['20/1', '2027-01-20'], ['1/12/26', '2026-12-01'], ['next Friday', '2026-11-13'],
  ])('reads %j as %s', (input, expected) => {
    expect(resolveRelativeDate(input, now, 'Pacific/Auckland')).toBe(expected);
  });

  it.each([
    ['yesterday', '2026-11-08'], ['Friday', '2026-11-06'], ['last Friday', '2026-11-06'], ['last Monday', '2026-11-02'], ['3 days ago', '2026-11-06'],
    ['the 20th', '2026-10-20'], ['1 Nov', '2026-11-01'], ['20 Dec', '2025-12-20'],
  ])('looks back for something already paid: %j is %s', (input, expected) => {
    expect(resolveRelativeDate(input, now, 'Pacific/Auckland', { past: true })).toBe(expected);
  });

  it.each(['2026-02-31', '31 Feb', '40th', '13/13', 'whenever'])('refuses %j', (input) => {
    expect(resolveRelativeDate(input, now, 'Pacific/Auckland')).toBeNull();
  });
});
