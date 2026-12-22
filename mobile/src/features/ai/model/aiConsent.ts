import AsyncStorage from '@react-native-async-storage/async-storage';

export type AiConsentScope = 'assistant' | 'documents';

// Bump a key's version when its consent text names a new provider or new data, so people are asked again.
// v2: the provider changed to Microsoft Azure (December 2026).
export const AI_CONSENT_KEY = 'ledgercraft.ai-consent.v2';
export const DOCUMENT_AI_CONSENT_KEY = 'ledgercraft.ai-consent.documents.v2';

const KEYS: Record<AiConsentScope, string> = {
  assistant: AI_CONSENT_KEY,
  documents: DOCUMENT_AI_CONSENT_KEY,
};

export { PRIVACY_POLICY_URL } from '@/constants/legalLinks';

// The assistant runs on Azure AI Foundry. Receipt scanning and document import use Azure Document Intelligence.
export const AI_PROVIDER_COMPANY = 'Microsoft Azure';
export const ASSISTANT_AI_PROVIDER = 'Azure AI Foundry';
export const DOCUMENT_AI_PROVIDERS = 'Azure Document Intelligence and Azure AI Foundry';

export async function hasAiConsent(scope: AiConsentScope): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(KEYS[scope]);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && typeof (parsed as { agreedAt?: unknown }).agreedAt === 'string';
  } catch {
    return false;
  }
}

export async function recordAiConsent(scope: AiConsentScope, now: Date = new Date()): Promise<void> {
  await AsyncStorage.setItem(KEYS[scope], JSON.stringify({ agreedAt: now.toISOString() }));
}
