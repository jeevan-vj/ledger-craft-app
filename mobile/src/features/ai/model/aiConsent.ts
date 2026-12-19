import AsyncStorage from '@react-native-async-storage/async-storage';

// Bump the version when the consent text names a new provider or new data, so people are asked again.
export const AI_CONSENT_KEY = 'ledgercraft.ai-consent.v1';

export const PRIVACY_POLICY_URL = 'https://easybiz.iamjeevan.com/privacy';

export async function hasAiConsent(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(AI_CONSENT_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && typeof (parsed as { agreedAt?: unknown }).agreedAt === 'string';
  } catch {
    return false;
  }
}

export async function recordAiConsent(now: Date = new Date()): Promise<void> {
  await AsyncStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ agreedAt: now.toISOString() }));
}
