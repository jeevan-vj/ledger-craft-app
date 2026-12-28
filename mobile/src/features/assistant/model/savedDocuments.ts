import AsyncStorage from '@react-native-async-storage/async-storage';

/** What each card in a chat already saved, so a reopened chat shows it as done instead of offering it again. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEEP = 50;

export function savedDocumentsKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.saved-documents.v1.${userId}.${organisationId}`;
}

export async function readSavedDocuments(userId: string, organisationId: string): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse((await AsyncStorage.getItem(savedDocumentsKey(userId, organisationId))) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter(([cardId, savedId]) => UUID.test(cardId) && typeof savedId === 'string' && UUID.test(savedId)));
  } catch {
    return {};
  }
}

export async function writeSavedDocuments(userId: string, organisationId: string, saved: Record<string, string>): Promise<void> {
  await AsyncStorage.setItem(savedDocumentsKey(userId, organisationId), JSON.stringify(Object.fromEntries(Object.entries(saved).slice(-KEEP))));
}
