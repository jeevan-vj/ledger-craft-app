import { describe, expect, it } from 'vitest';
import type { ProposalDraft } from './assistantDraft';
import { dueDateChoices, nextGuidedQuestion } from './guidedQuestion';

const draft = (patch: Partial<ProposalDraft> = {}): ProposalDraft => ({
  customerId: '11111111-1111-4111-8111-111111111111',
  customerName: 'Mike Ross',
  issueDate: '2026-12-19',
  dueDate: '2027-01-20',
  taxInclusive: false,
  taxRate: '15',
  notes: '',
  lines: [{ description: 'Labour', quantity: '2', rate: '95', unit: 'h', itemId: null }],
  ...patch,
});

describe('nextGuidedQuestion', () => {
  it('asks one thing at a time: customer, then price, then GST, then due date', () => {
    expect(nextGuidedQuestion(draft({ customerId: null, rate: undefined } as Partial<ProposalDraft>))).toEqual({ kind: 'customer' });
    expect(nextGuidedQuestion(draft({ lines: [{ description: 'Mixer', quantity: '1', rate: '', unit: '', itemId: null }] }))).toEqual({ kind: 'rate', index: 0, description: 'Mixer' });
    expect(nextGuidedQuestion(draft({ taxInclusive: null }))).toEqual({ kind: 'tax' });
    expect(nextGuidedQuestion(draft({ dueDate: '' }))).toEqual({ kind: 'dueDate' });
  });

  it('has nothing to ask once the draft is complete', () => {
    expect(nextGuidedQuestion(draft())).toBeNull();
  });
});

describe('dueDateChoices', () => {
  it('offers 7 and 14 days and the 20th of next month from the issue date', () => {
    expect(dueDateChoices('2026-12-19')).toEqual([
      { label: 'In 7 days', value: '2026-12-26' },
      { label: 'In 14 days', value: '2027-01-02' },
      { label: '20th of next month', value: '2027-01-20' },
    ]);
  });

  it('returns no choices for an invalid issue date', () => {
    expect(dueDateChoices('not a date')).toEqual([]);
  });
});
