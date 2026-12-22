type AppleJwk = JsonWebKey & { kid?: string };

export const appleIssuer = 'https://appleid.apple.com';
const appleKeysUrl = 'https://appleid.apple.com/auth/keys';
const jwksCacheMs = 5 * 60 * 1000;
const unknownKidRefetchIntervalMs = 60 * 1000;

let cachedKeys: { expiresAt: number; keys: AppleJwk[] } | null = null;
let lastUnknownKidRefetchAt = 0;

export function clearAppleJwksCache(): void {
  cachedKeys = null;
  lastUnknownKidRefetchAt = 0;
}

function decodeBase64Url(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64url'));
}

function decodeJson<T>(value: string): T | null {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function fetchAppleKeys(): Promise<AppleJwk[]> {
  const response = await fetch(appleKeysUrl);
  if (!response.ok) return cachedKeys?.keys ?? [];
  const body = await response.json() as { keys?: AppleJwk[] };
  cachedKeys = { expiresAt: Date.now() + jwksCacheMs, keys: body.keys ?? [] };
  return cachedKeys.keys;
}

async function applePublicKey(kid: string): Promise<AppleJwk | null> {
  if (!cachedKeys || cachedKeys.expiresAt <= Date.now()) await fetchAppleKeys();
  const cached = cachedKeys?.keys.find((key) => key.kid === kid);
  if (cached) return cached;
  const now = Date.now();
  if (now - lastUnknownKidRefetchAt < unknownKidRefetchIntervalMs) return null;
  lastUnknownKidRefetchAt = now;
  const refreshed = await fetchAppleKeys();
  return refreshed.find((key) => key.kid === kid) ?? null;
}

/** Apple sends `email_verified` and `is_private_email` as booleans or as "true"/"false" strings. */
export function appleBooleanClaim(value: unknown): boolean {
  return value === true || value === 'true';
}

export type AppleIdTokenOptions = {
  /** Accepted `aud` values: the iOS bundle id and, for web, the Services ID. */
  audiences: readonly string[];
  /**
   * The raw nonce the client generated. Apple echoes either the raw value or its
   * SHA-256 hex digest, depending on what the client passed to Apple.
   */
  nonce?: string;
};

/**
 * Verify an Apple identity token: RS256 signature against Apple's JWKS, issuer,
 * audience, expiry, and (when given) nonce. Returns the claims or null.
 */
export async function verifyAppleIdToken(token: string, options: AppleIdTokenOptions): Promise<Record<string, unknown> | null> {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  const header = decodeJson<{ alg?: unknown; kid?: unknown }>(parts[0]);
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  const jwk = await applePublicKey(header.kid);
  if (!jwk) return null;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return null;
  }
  if (!valid) return null;
  const payload = decodeJson<Record<string, unknown>>(parts[1]);
  if (!payload) return null;
  if (payload.iss !== appleIssuer) return null;
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.some((aud) => typeof aud === 'string' && options.audiences.includes(aud))) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) return null;
  if (options.nonce !== undefined) {
    if (typeof payload.nonce !== 'string') return null;
    if (payload.nonce !== options.nonce && payload.nonce !== await sha256Hex(options.nonce)) return null;
  }
  return payload;
}
