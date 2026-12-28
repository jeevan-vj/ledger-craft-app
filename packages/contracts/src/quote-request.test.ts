import { describe, expect, it } from 'vitest';
import { quoteRequestWebhookSchema } from './quote-request';

const base = { requestId: 'web-1', name: 'Sam Lee', email: 'sam@example.com', message: 'Paint two rooms' };

describe('quote request webhook contract', () => {
  it('needs only an id, name, email and message', () => {
    expect(quoteRequestWebhookSchema.parse(base)).toEqual({ ...base, items: [] });
    for (const key of ['requestId', 'name', 'email', 'message'] as const) {
      expect(quoteRequestWebhookSchema.safeParse({ ...base, [key]: ' ' }).success).toBe(false);
    }
  });

  it('stores quantities as decimal text and defaults to one', () => {
    const parsed = quoteRequestWebhookSchema.parse({ ...base, items: [
      { description: 'Room', quantity: 2 }, { description: 'Trim', quantity: '2.5' }, { description: 'Door' },
    ] });
    expect(parsed.items.map((item) => item.quantity)).toEqual(['2', '2.5', '1']);
  });

  it.each([0, -1, '', '1e3', 1e21, '1.23456', 'two'])('rejects quantity %j', (quantity) => {
    expect(quoteRequestWebhookSchema.safeParse({ ...base, items: [{ description: 'Room', quantity }] }).success).toBe(false);
  });

  it('rejects ownership ids, line breaks in the name and oversized input', () => {
    expect(quoteRequestWebhookSchema.safeParse({ ...base, organisationId: 'x' }).success).toBe(false);
    expect(quoteRequestWebhookSchema.safeParse({ ...base, name: 'Sam\r\nBcc: x@example.com' }).success).toBe(false);
    expect(quoteRequestWebhookSchema.safeParse({ ...base, message: 'x'.repeat(5001) }).success).toBe(false);
    expect(quoteRequestWebhookSchema.safeParse({ ...base, items: Array.from({ length: 51 }, () => ({ description: 'Room' })) }).success).toBe(false);
  });
});
