import { describe, expect, it } from 'vitest';
import type { AssistantProposal } from '@ledgercraft/contracts';
import { carryEdits, draftFromProposal, pickedCustomer, stepQuantity } from './assistantDraft';

const line = (description: string, quantity = '1', rate: string | null = '100.00') => ({ description, quantity, rate, unit: null, itemId: null, missing: [] });

function proposal(patch: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: '11111111-1111-4111-8111-111111111111', kind: 'invoice', status: 'needs_input', customerId: 'c1', customerName: 'Sarah',
    date: '2026-11-09', dueDate: null, taxInclusive: null, taxRate: '15', currency: 'NZD', notes: null,
    lines: [line('Labour'), line('Parts')], missing: [], totals: null, actions: { saveDraft: true, send: false }, ...patch,
  };
}

describe('carryEdits', () => {
  it('keeps card changes the reply did not touch, and takes what the reply changed', () => {
    const before = proposal();
    const edited = { ...draftFromProposal(before), taxInclusive: false, dueDate: '2026-11-16' };
    edited.lines = [{ ...edited.lines[0], quantity: '4' }, edited.lines[1]];
    const carried = carryEdits(before, edited, proposal({ dueDate: '2026-11-20', lines: [line('Labour'), line('Parts'), line('Callout')] }));
    expect(carried).toMatchObject({ taxInclusive: false, dueDate: '2026-11-20' });
    expect(carried?.lines.map((row) => [row.description, row.quantity])).toEqual([['Labour', '4'], ['Parts', '1'], ['Callout', '1']]);
  });

  it('keeps a removed line removed and an added line added', () => {
    const before = proposal();
    const base = draftFromProposal(before);
    expect(carryEdits(before, { ...base, lines: [base.lines[1]] }, proposal({ taxInclusive: true }))?.lines.map((row) => row.description)).toEqual(['Parts']);
    const added = { description: 'Travel', quantity: '1', rate: '20', unit: '', itemId: null };
    expect(carryEdits(before, { ...base, lines: [...base.lines, added] }, proposal({ taxInclusive: true }))?.lines.map((row) => row.description)).toEqual(['Labour', 'Parts', 'Travel']);
  });

  it('starts clean for other work, another customer, or an untouched card', () => {
    const before = proposal();
    const edited = { ...draftFromProposal(before), taxInclusive: false };
    expect(carryEdits(before, edited, proposal({ kind: 'quote' }))).toBeNull();
    expect(carryEdits(before, edited, proposal({ customerId: 'c2' }))).toBeNull();
    expect(carryEdits(before, edited, proposal({ lines: [line('Painting')] }))).toBeNull();
    expect(carryEdits(before, draftFromProposal(before), proposal())).toBeNull();
  });
});

describe('pickedCustomer', () => {
  it('tells the server about a customer tapped on the card, and nothing else', () => {
    const before = proposal();
    const own = draftFromProposal(before);
    expect(pickedCustomer(before, own)).toEqual({});
    expect(pickedCustomer(before, { ...own, customerId: 'c9' })).toEqual({ pickedCustomerId: 'c9' });
    expect(pickedCustomer(undefined, undefined)).toEqual({});
  });
});

describe('stepQuantity', () => {
  it('steps by one and never reaches zero', () => {
    expect([stepQuantity('1', 1), stepQuantity('1.5', -1), stepQuantity('1', -1), stepQuantity('', 1)]).toEqual(['2', '0.5', '1', '1']);
  });
});
