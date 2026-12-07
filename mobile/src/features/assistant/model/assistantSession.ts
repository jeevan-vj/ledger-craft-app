import AsyncStorage from '@react-native-async-storage/async-storage';

export function assistantConversationKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.conversation.${userId}.${organisationId}`;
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
