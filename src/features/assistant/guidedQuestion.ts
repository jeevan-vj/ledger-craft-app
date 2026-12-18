import { realCalendarDay, type ProposalDraft } from './assistantDraft';

/** The one thing the chat asks next, so a draft is finished by tapping rather than filling a form. */
export type GuidedQuestion =
  | { kind: 'customer' }
  | { kind: 'rate'; index: number; description: string }
  | { kind: 'tax' }
  | { kind: 'dueDate' };

export function nextGuidedQuestion(draft: ProposalDraft): GuidedQuestion | null {
  if (!draft.customerId) return { kind: 'customer' };
  const index = draft.lines.findIndex((line) => line.rate.trim() === '');
  if (index !== -1) return { kind: 'rate', index, description: draft.lines[index]?.description || 'this line' };
  if (draft.taxInclusive === null) return { kind: 'tax' };
  if (!draft.dueDate) return { kind: 'dueDate' };
  return null;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Common NZ payment terms, counted from the invoice's issue date. */
export function dueDateChoices(issueDate: string): { label: string; value: string }[] {
  if (!realCalendarDay(issueDate)) return [];
  const [year, month, day] = issueDate.split('-').map(Number) as [number, number, number];
  const plus = (days: number) => isoDay(new Date(Date.UTC(year, month - 1, day + days)));
  return [
    { label: 'In 7 days', value: plus(7) },
    { label: 'In 14 days', value: plus(14) },
    { label: '20th of next month', value: isoDay(new Date(Date.UTC(year, month, 20))) },
  ];
}
