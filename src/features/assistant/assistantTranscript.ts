import { assistantPartSchema, type AssistantPart, type ConversationDto } from '@ledgercraft/contracts';
import { z } from 'zod';
import { draftFromProposal, type ProposalDraft } from './assistantDraft';

export type TranscriptItem =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'assistant'; parts: AssistantPart[]; preview?: string; status?: string };

const partsSchema = z.array(assistantPartSchema).min(1);

export function transcriptFromConversation(conversation: ConversationDto): {
  items: TranscriptItem[];
  drafts: Record<string, ProposalDraft>;
} {
  const items: TranscriptItem[] = [];
  const drafts: Record<string, ProposalDraft> = {};
  for (const message of conversation.messages) {
    if (message.role === 'user') {
      items.push({ id: message.id, role: 'user', text: message.content });
      continue;
    }
    if (message.role !== 'assistant') continue;
    const parsed = partsSchema.safeParse(message.metadata && typeof message.metadata === 'object'
      ? (message.metadata as { parts?: unknown }).parts
      : undefined);
    const parts = parsed.success ? parsed.data : [{ type: 'text' as const, text: message.content }];
    for (const part of parts) {
      if (part.type === 'proposal') drafts[part.proposal.id] = draftFromProposal(part.proposal);
    }
    items.push({ id: message.id, role: 'assistant', parts });
  }
  return { items, drafts };
}
