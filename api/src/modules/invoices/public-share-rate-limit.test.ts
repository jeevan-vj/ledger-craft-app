import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';

const LIMIT = 60;

function fromIp(ip: string) {
  return { 'CF-Connecting-IP': ip };
}

describe('public invoice share rate limit', () => {
  it('returns 429 with Retry-After once one client exceeds the public share limit', async () => {
    const app = createApp();
    for (let request = 0; request < LIMIT; request += 1) {
      const allowed = await app.request(`/api/public/invoices/token-${request}`, { headers: fromIp('198.51.100.10') });
      expect(allowed.status).not.toBe(429);
    }
    const limited = await app.request('/api/public/invoices/token-next', { headers: fromIp('198.51.100.10') });
    expect(limited.status).toBe(429);
    const retryAfter = Number(limited.headers.get('Retry-After'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await limited.json()).toMatchObject({ error: { code: 'PUBLIC_SHARE_RATE_LIMITED' } });

    const otherClient = await app.request('/api/public/invoices/token-next', { headers: fromIp('198.51.100.11') });
    expect(otherClient.status).not.toBe(429);
  });

  it('limits public attachment downloads too', async () => {
    const app = createApp();
    for (let request = 0; request < LIMIT; request += 1) {
      const allowed = await app.request(`/api/public/invoices/token/attachments/a-${request}`, { headers: fromIp('198.51.100.20') });
      expect(allowed.status).not.toBe(429);
    }
    const limited = await app.request('/api/public/invoices/token/attachments/a-next', { headers: fromIp('198.51.100.20') });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('opens a fresh window after the limit period', async () => {
    const { consumePublicShareRateLimit } = await import('./public-share-rate-limit');
    const start = new Date('2026-12-01T00:00:00.000Z');
    for (let request = 0; request < 2; request += 1) {
      expect(consumePublicShareRateLimit('fixture', 'client', 2, 60_000, start)).toEqual({ allowed: true });
    }
    expect(consumePublicShareRateLimit('fixture', 'client', 2, 60_000, new Date(start.getTime() + 15_000)))
      .toEqual({ allowed: false, retryAfterSeconds: 45 });
    expect(consumePublicShareRateLimit('fixture', 'client', 2, 60_000, new Date(start.getTime() + 60_000))).toEqual({ allowed: true });
  });
});
