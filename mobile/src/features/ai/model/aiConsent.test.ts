import AsyncStorage from '@react-native-async-storage/async-storage';
import { AI_CONSENT_KEY, hasAiConsent, recordAiConsent } from './aiConsent';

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
    expect(await hasAiConsent()).toBe(false);
    await recordAiConsent(new Date('2026-12-19T01:00:00.000Z'));
    expect(await hasAiConsent()).toBe(true);
    expect(JSON.parse((await AsyncStorage.getItem(AI_CONSENT_KEY)) ?? '{}')).toEqual({ agreedAt: '2026-12-19T01:00:00.000Z' });
  });

  it('asks again when the stored value cannot be read', async () => {
    await AsyncStorage.setItem(AI_CONSENT_KEY, 'not json');
    expect(await hasAiConsent()).toBe(false);
  });

  it('asks again when storage fails', async () => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('disk'));
    expect(await hasAiConsent()).toBe(false);
  });
});
