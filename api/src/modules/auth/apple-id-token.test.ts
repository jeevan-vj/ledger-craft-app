import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appleBooleanClaim, clearAppleJwksCache, verifyAppleIdToken } from './apple-id-token';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'apple-key', alg: 'RS256', use: 'sig' };
const audiences = ['com.easybizinvoice.app'];

function signToken(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'apple-key' }, key = privateKey): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const encodedHeader = encode(header);
  const encodedPayload = encode(claims);
  if (header.alg === 'none') return `${encodedHeader}.${encodedPayload}.`;
  const signature = createSign('RSA-SHA256').update(`${encodedHeader}.${encodedPayload}`).sign(key).toString('base64url');
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    aud: 'com.easybizinvoice.app',
    iss: 'https://appleid.apple.com',
    sub: '001234.apple-subject.0001',
    email: 'owner@example.com',
    email_verified: 'true',
    exp: Math.floor(Date.now() / 1000) + 600,
    iat: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

function mockKeys(keys: unknown[][]) {
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const batch = keys[Math.min(calls.length, keys.length) - 1] ?? [];
    return new Response(JSON.stringify({ keys: batch }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}

describe('Apple ID token verification', () => {
  afterEach(() => {
    clearAppleJwksCache();
    vi.restoreAllMocks();
  });

  it('accepts a valid RS256 token signed by an Apple key and fetches keys from Apple', async () => {
    const calls = mockKeys([[publicJwk]]);
    const payload = await verifyAppleIdToken(signToken(claims()), { audiences });
    expect(payload?.sub).toBe('001234.apple-subject.0001');
    expect(calls).toEqual(['https://appleid.apple.com/auth/keys']);
  });

  it('accepts any configured audience, such as a web Services ID', async () => {
    mockKeys([[publicJwk]]);
    const token = signToken(claims({ aud: 'com.easybizinvoice.web' }));
    await expect(verifyAppleIdToken(token, { audiences })).resolves.toBeNull();
    await expect(verifyAppleIdToken(token, { audiences: [...audiences, 'com.easybizinvoice.web'] })).resolves.not.toBeNull();
  });

  it('rejects alg none, a bad signature, the wrong audience, the wrong issuer, an expired token, and a missing subject', async () => {
    mockKeys([[publicJwk]]);
    await expect(verifyAppleIdToken(signToken(claims(), { alg: 'none', kid: 'apple-key' }), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    await expect(verifyAppleIdToken(signToken(claims(), { alg: 'RS256', kid: 'apple-key' }, other), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    await expect(verifyAppleIdToken(signToken(claims({ aud: 'com.attacker.app' })), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    await expect(verifyAppleIdToken(signToken(claims({ iss: 'https://accounts.google.com' })), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    await expect(verifyAppleIdToken(signToken(claims({ exp: Math.floor(Date.now() / 1000) - 60 })), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    await expect(verifyAppleIdToken(signToken(claims({ sub: '' })), { audiences })).resolves.toBeNull();
    clearAppleJwksCache();
    await expect(verifyAppleIdToken(signToken(claims(), { alg: 'HS256', kid: 'apple-key' }), { audiences })).resolves.toBeNull();
    await expect(verifyAppleIdToken('not-a-jwt', { audiences })).resolves.toBeNull();
  });

  it('checks the nonce as either the raw value or its SHA-256 digest', async () => {
    mockKeys([[publicJwk]]);
    const raw = 'raw-nonce-value';
    const hashed = createHash('sha256').update(raw).digest('hex');
    await expect(verifyAppleIdToken(signToken(claims({ nonce: raw })), { audiences, nonce: raw })).resolves.not.toBeNull();
    await expect(verifyAppleIdToken(signToken(claims({ nonce: hashed })), { audiences, nonce: raw })).resolves.not.toBeNull();
    await expect(verifyAppleIdToken(signToken(claims({ nonce: 'other' })), { audiences, nonce: raw })).resolves.toBeNull();
    await expect(verifyAppleIdToken(signToken(claims()), { audiences, nonce: raw })).resolves.toBeNull();
  });

  it('refetches JWKS once for an unknown kid and then rejects without another fetch', async () => {
    const calls = mockKeys([[{ ...publicJwk, kid: 'old-key' }], [{ ...publicJwk, kid: 'still-old' }]]);
    const token = signToken(claims(), { alg: 'RS256', kid: 'rotated-key' });
    await expect(verifyAppleIdToken(token, { audiences })).resolves.toBeNull();
    expect(calls).toHaveLength(2);
    await expect(verifyAppleIdToken(token, { audiences })).resolves.toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('picks up a rotated key on refetch', async () => {
    mockKeys([[{ ...publicJwk, kid: 'old-key' }], [publicJwk]]);
    await expect(verifyAppleIdToken(signToken(claims()), { audiences })).resolves.not.toBeNull();
  });

  it('reads Apple boolean claims sent as booleans or strings', () => {
    expect(appleBooleanClaim(true)).toBe(true);
    expect(appleBooleanClaim('true')).toBe(true);
    expect(appleBooleanClaim(false)).toBe(false);
    expect(appleBooleanClaim('false')).toBe(false);
    expect(appleBooleanClaim(undefined)).toBe(false);
  });
});
