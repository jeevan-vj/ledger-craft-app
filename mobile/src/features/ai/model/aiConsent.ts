import AsyncStorage from '@react-native-async-storage/async-storage';

export type AiConsentScope = 'assistant' | 'documents';

// Bump a key's version when its consent text names a new provider or new data, so people are asked again.
export const AI_CONSENT_KEY = 'ledgercraft.ai-consent.v1';
export const DOCUMENT_AI_CONSENT_KEY = 'ledgercraft.ai-consent.documents.v1';

const KEYS: Record<AiConsentScope, string> = {
  assistant: AI_CONSENT_KEY,
  documents: DOCUMENT_AI_CONSENT_KEY,
};

export const PRIVACY_POLICY_URL = 'https://easybiz.iamjeevan.com/privacy';

// Receipt scanning and document import use OpenAI or xAI when the server has their keys, and Cloudflare Workers AI otherwise.
export const DOCUMENT_AI_PROVIDERS = 'OpenAI, xAI or Cloudflare Workers AI';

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
