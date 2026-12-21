import type { AssistantPart, AssistantProposal, AssistantSuggestedReply } from '@ledgercraft/contracts';

export type NextPromptChip = { id: string; text: string };

/** The server's tappable next replies in a turn: the last suggested_replies part, if any. */
export function suggestedRepliesOf(parts: readonly AssistantPart[]): AssistantSuggestedReply[] {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part.type === 'suggested_replies') return part.replies;
  }
  return [];
}

export type NextPromptDraft = {
  customerId: string | null;
  dueDate: string;
  taxInclusive: boolean | null;
  lines: { description: string; rate: string }[];
};

const cap = 4;

export function nextPromptChips(
  parts: AssistantPart[],
  drafts: Record<string, NextPromptDraft> = {},
): NextPromptChip[] {
  const customerPicks = parts.some((part) => part.type === 'quick_picks' && part.field === 'customerId');
  const chips: NextPromptChip[] = [];
  for (const part of parts) {
    if (part.type !== 'proposal' || part.proposal.status !== 'needs_input') continue;
    chips.push(...proposalChips(part.proposal, drafts[part.proposal.id], customerPicks));
  }
  const unique: NextPromptChip[] = [];
  const seen = new Set<string>();
  for (const chip of chips) {
    if (seen.has(chip.text)) continue;
    seen.add(chip.text);
    unique.push(chip);
    if (unique.length === cap) break;
  }
  return unique;
}

function proposalChips(proposal: AssistantProposal, draft: NextPromptDraft | undefined, skipCustomer: boolean): NextPromptChip[] {
  const missing = new Set(proposal.missing);
  const customerId = draft ? draft.customerId : proposal.customerId;
  const taxInclusive = draft ? draft.taxInclusive : proposal.taxInclusive;
  const dueDate = (draft ? draft.dueDate : proposal.dueDate ?? '').trim();
  const chips: NextPromptChip[] = [];
  if (!skipCustomer && (missing.has('customer') || missing.has('customerId')) && !customerId) {
    chips.push({ id: `${proposal.id}:customer`, text: 'Add the customer' });
  }
  proposal.lines.forEach((line, index) => {
    const rate = (draft?.lines[index]?.rate ?? line.rate ?? '').trim();
    const needsRate = line.missing.includes('rate') || missing.has(`lines.${index}.rate`);
    if (needsRate && rate === '') {
      chips.push({ id: `${proposal.id}:rate:${index}`, text: `Add a price for ${line.description}` });
    }
  });
  if (missing.has('taxInclusive') && taxInclusive === null) {
    chips.push({ id: `${proposal.id}:gst`, text: 'Choose GST treatment' });
  }
  if (missing.has('dueDate') && dueDate === '') {
    chips.push({ id: `${proposal.id}:due`, text: 'Set the due date' });
  }
  return chips;
}
