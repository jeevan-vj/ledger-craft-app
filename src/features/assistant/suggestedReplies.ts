import type { AssistantPart, AssistantSuggestedReply } from '@ledgercraft/contracts';

/** The server's tappable next replies in a turn: the last suggested_replies part, if any. */
export function suggestedRepliesOf(parts: readonly AssistantPart[]): AssistantSuggestedReply[] {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part.type === 'suggested_replies') return part.replies;
  }
  return [];
}
