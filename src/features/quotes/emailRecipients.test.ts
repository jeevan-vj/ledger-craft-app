import { expect, it } from 'vitest';
import { parseEmailRecipients } from './emailRecipients';

it('splits, de-duplicates and validates typed recipients', () => {
  expect(parseEmailRecipients(' a@example.test, b@example.test; a@example.test ')).toEqual({ to: ['a@example.test', 'b@example.test'], error: null });
  expect(parseEmailRecipients('  ').error).toBe('Enter an email address');
  expect(parseEmailRecipients('a@example.test, nope').error).toContain('nope');
  expect(parseEmailRecipients('1@a.nz 2@a.nz 3@a.nz 4@a.nz 5@a.nz 6@a.nz').error).toContain('5 addresses');
});
