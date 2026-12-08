import AsyncStorage from '@react-native-async-storage/async-storage';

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

export async function readAssistantConversationId(userId: string, organisationId: string): Promise<string | null> {
  return AsyncStorage.getItem(assistantConversationKey(userId, organisationId));
}

export async function writeAssistantConversationId(userId: string, organisationId: string, conversationId: string): Promise<void> {
  await AsyncStorage.setItem(assistantConversationKey(userId, organisationId), conversationId);
}

export async function clearAssistantConversationId(userId: string, organisationId: string): Promise<void> {
  await AsyncStorage.removeItem(assistantConversationKey(userId, organisationId));
}

export async function readAssistantTurnId(userId: string, organisationId: string): Promise<string | null> {
  return AsyncStorage.getItem(assistantTurnKey(userId, organisationId));
}

export async function writeAssistantTurnId(userId: string, organisationId: string, turnId: string): Promise<void> {
  await AsyncStorage.setItem(assistantTurnKey(userId, organisationId), turnId);
}

export async function clearAssistantTurnId(userId: string, organisationId: string): Promise<void> {
  await AsyncStorage.removeItem(assistantTurnKey(userId, organisationId));
}
