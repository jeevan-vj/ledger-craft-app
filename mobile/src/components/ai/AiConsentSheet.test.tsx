import { ASSISTANT_CONSENT, IMPORT_CONSENT, RECEIPT_CONSENT } from './AiConsentSheet';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));

describe('AI consent copy', () => {
  it('names Microsoft Azure as the AI provider for the assistant and for reading documents', () => {
    expect(ASSISTANT_CONSENT.intro).toMatch(/Azure AI Foundry/);
    expect(ASSISTANT_CONSENT.intro).toMatch(/Microsoft/);
    for (const copy of [IMPORT_CONSENT, RECEIPT_CONSENT]) {
      expect(copy.intro).toMatch(/Azure Document Intelligence/);
      expect(copy.intro).toMatch(/Microsoft/);
    }
  });

  it('no longer names the previous providers', () => {
    for (const copy of [ASSISTANT_CONSENT, IMPORT_CONSENT, RECEIPT_CONSENT]) {
      const text = [copy.title, copy.intro, ...copy.sent, copy.closing].join(' ');
      expect(text).not.toMatch(/Cloudflare|OpenAI|xAI|Workers AI/);
    }
  });
});
