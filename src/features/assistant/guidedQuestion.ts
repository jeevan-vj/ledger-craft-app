import type { AssistantPart } from '@ledgercraft/contracts';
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

/** Common NZ payment terms, or how long a quote usually stands, counted from the issue date. */
export function dueDateChoices(issueDate: string, kind: 'invoice' | 'quote' = 'invoice'): { label: string; value: string }[] {
  if (!realCalendarDay(issueDate)) return [];
  const [year, month, day] = issueDate.split('-').map(Number) as [number, number, number];
  const plus = (days: number) => isoDay(new Date(Date.UTC(year, month - 1, day + days)));
  if (kind === 'quote') return [14, 30, 60].map((days) => ({ label: `${days} days`, value: plus(days) }));
  return [
    { label: 'In 7 days', value: plus(7) },
    { label: 'In 14 days', value: plus(14) },
    { label: '20th of next month', value: isoDay(new Date(Date.UTC(year, month, 20))) },
  ];
}

/** The card under this text asks the same thing, and stops asking once it is answered. The text would stay. */
export function repeatsCardQuestion(parts: readonly AssistantPart[], text: string): boolean {
  return /\?$|details are still missing\.$/.test(text) && parts.some((part) => part.type === 'proposal' && part.proposal.status === 'needs_input');
}

/** A later step of the same job may already be saved, so only another customer's draft is called "not saved". */
export function earlierDraftLabel(kind: 'invoice' | 'quote', draft: ProposalDraft, latest: ProposalDraft | undefined): string {
  const sameJob = Boolean(latest) && (!draft.customerId || draft.customerId === latest?.customerId);
  return `Earlier ${kind}${draft.customerName ? ` for ${draft.customerName}` : ''}${sameJob ? '' : ', not saved'}. Show it`;
}
