import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ProposalDraft } from './assistantDraft';
import { GuidedQuestionCard } from './GuidedQuestionCard';

const draft: ProposalDraft = {
  customerId: 'c1',
  customerName: 'Sarah Chen',
  issueDate: '2026-11-09',
  dueDate: '',
  taxInclusive: true,
  taxRate: '15',
  notes: '',
  lines: [{ description: 'Plumbing', quantity: '3', rate: '120', itemId: null }],
} as unknown as ProposalDraft;

describe('due date question', () => {
  it('waits for Set date, and only takes a whole date on or after the issue date', () => {
    const onAnswer = vi.fn();
    render(<GuidedQuestionCard question={{ kind: 'dueDate' }} draft={draft} onAnswer={onAnswer} />);
    const picker = screen.getByLabelText('Pick a due date');
    const set = screen.getByRole('button', { name: 'Set date' });
    // Chromium fires change while the year is still being typed.
    fireEvent.change(picker, { target: { value: '0002-11-20' } });
    expect(onAnswer).not.toHaveBeenCalled();
    expect(set).toBeDisabled();
    fireEvent.change(picker, { target: { value: '2026-11-01' } });
    expect(set).toBeDisabled();
    fireEvent.change(picker, { target: { value: '2026-11-20' } });
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(set);
    expect(onAnswer).toHaveBeenCalledWith({ ...draft, dueDate: '2026-11-20' });
  });
});
