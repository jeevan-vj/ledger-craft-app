const GENERIC_TITLES = new Set(['assistant', 'new thread']);

export function assistantConversationKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.conversation.${userId}.${organisationId}`;
}

export function assistantTurnKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.turn.${userId}.${organisationId}`;
}

export function assistantSessionLabel(session: { title?: string | null; snippet?: string | null }): string {
  const title = session.title?.trim() ?? '';
  if (title && !GENERIC_TITLES.has(title.toLowerCase())) return title;
  return session.snippet?.trim() || title || 'Assistant';
}
