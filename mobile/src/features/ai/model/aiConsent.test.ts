import AsyncStorage from '@react-native-async-storage/async-storage';
import { AI_CONSENT_KEY, DOCUMENT_AI_CONSENT_KEY, hasAiConsent, recordAiConsent } from './aiConsent';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { store.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { store.delete(key); }),
    clear: jest.fn(async () => { store.clear(); }),
  };
});

describe('AI data consent', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('has no consent until the person agrees', async () => {
    expect(await hasAiConsent('assistant')).toBe(false);
    await recordAiConsent('assistant', new Date('2026-12-19T01:00:00.000Z'));
    expect(await hasAiConsent('assistant')).toBe(true);
    expect(JSON.parse((await AsyncStorage.getItem(AI_CONSENT_KEY)) ?? '{}')).toEqual({ agreedAt: '2026-12-19T01:00:00.000Z' });
  });

  it('keeps assistant and document consent separate, because they name different providers', async () => {
    await recordAiConsent('assistant');
    expect(await hasAiConsent('documents')).toBe(false);
    await recordAiConsent('documents');
    expect(await hasAiConsent('documents')).toBe(true);
    expect(await AsyncStorage.getItem(DOCUMENT_AI_CONSENT_KEY)).not.toBeNull();
  });

  it('asks again when the stored value cannot be read', async () => {
    await AsyncStorage.setItem(AI_CONSENT_KEY, 'not json');
    expect(await hasAiConsent('assistant')).toBe(false);
  });

  it('asks again when storage fails', async () => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('disk'));
    expect(await hasAiConsent('assistant')).toBe(false);
  });
});
