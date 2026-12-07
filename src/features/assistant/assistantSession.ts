export function assistantConversationKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.conversation.${userId}.${organisationId}`;
}
