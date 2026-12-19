import * as ExpoCrypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { captureGoogleSignInFailure } from '@/observability/sentry';

export const googleCallbackUrl = 'easybizinvoice://auth/google';
const pendingKey = 'ledgercraft.google.pending';

export type GoogleReturn = {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
};

export type PendingGoogleSignIn = {
  state: string;
  verifier: string;
  expiresAt?: number;
};

let pendingMemory: PendingGoogleSignIn | null = null;

export function readExactGoogleReturn(url: string): GoogleReturn | null {
  const withoutHash = url.split('#')[0] ?? '';
  const queryIndex = withoutHash.indexOf('?');
  const path = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  if (path !== googleCallbackUrl) return null;
  const params = new URLSearchParams(queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1));
  return {
    code: params.get('code'),
    state: params.get('state'),
    error: params.get('error'),
    errorDescription: params.get('error_description'),
  };
}

export const googlePendingTtlMs = 2 * 60 * 1000;

type StoredPending = PendingGoogleSignIn & { expiresAt: number };

function storedPending(value: string | null): StoredPending | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as StoredPending;
    if (!parsed.state || !parsed.verifier || typeof parsed.expiresAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function savePendingGoogleSignIn(pending: PendingGoogleSignIn): Promise<void> {
  const expiresAt = pending.expiresAt ?? Date.now() + googlePendingTtlMs;
  if (expiresAt <= Date.now()) {
    await clearPendingGoogleSignIn();
    return;
  }
  const stored: StoredPending = { state: pending.state, verifier: pending.verifier, expiresAt };
  pendingMemory = stored;
  await SecureStore.setItemAsync(pendingKey, JSON.stringify(stored));
}

export async function loadPendingGoogleSignIn(): Promise<PendingGoogleSignIn | null> {
  const stored = pendingMemory?.expiresAt ? pendingMemory as StoredPending : storedPending(await SecureStore.getItemAsync(pendingKey));
  if (!stored || stored.expiresAt <= Date.now()) {
    if (stored) await clearPendingGoogleSignIn();
    return null;
  }
  pendingMemory = stored;
  return stored;
}

export async function clearPendingGoogleSignIn(): Promise<void> {
  pendingMemory = null;
  await SecureStore.deleteItemAsync(pendingKey);
}

export function googleSignInErrorMessage(error: string | null, description?: string | null): string | null {
  if (!error) return null;
  const code = error.toLowerCase();
  const detail = (description ?? '').toLowerCase();
  if (code === 'access_denied' && detail.includes('denied')) return 'Google sign-in was denied.';
  if (code === 'access_denied' || code === 'cancelled' || code === 'user_cancelled') return 'Google sign-in was cancelled.';
  if (code === 'google_sign_in_disabled' || code === 'oauth_provider_not_found') return 'Google sign-in is not available.';
  if (code === 'unable_to_get_user_info' || code === 'email_not_verified') return 'Google did not confirm this email address.';
  if (code === 'account_not_linked' || code === 'unable_to_link_account') return 'This Google account could not be linked. Sign in with your email and password.';
  if (code === 'state_mismatch' || code === 'state_not_found' || code === 'invalid_code') return 'Google sign-in did not finish. Try again.';
  return 'Google sign-in did not finish. Try again.';
}

export function googleCallbackKind(error: string | null, description?: string | null): 'cancelled' | 'denied' | 'disabled' | 'failed' | null {
  const message = googleSignInErrorMessage(error, description);
  if (!message) return null;
  if (message.includes('cancelled')) return 'cancelled';
  if (message.includes('denied')) return 'denied';
  if (message.includes('not available')) return 'disabled';
  return 'failed';
}

const base64UrlAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = index + 1 < bytes.length ? bytes[index + 1]! : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2]! : 0;
    const chunk = (first << 16) | (second << 8) | third;
    output += base64UrlAlphabet[(chunk >> 18) & 63];
    output += base64UrlAlphabet[(chunk >> 12) & 63];
    if (index + 1 < bytes.length) output += base64UrlAlphabet[(chunk >> 6) & 63];
    if (index + 2 < bytes.length) output += base64UrlAlphabet[chunk & 63];
  }
  return output;
}

// Hermes has no global Web Crypto. getRandomBytesAsync uses the platform CSPRNG
// and does not fall back to Math.random. SHA-256 is the platform digest.
export async function randomGoogleSecret(): Promise<string> {
  const bytes = await ExpoCrypto.getRandomBytesAsync(32);
  return bytesToBase64Url(bytes);
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await ExpoCrypto.digestStringAsync(
    ExpoCrypto.CryptoDigestAlgorithm.SHA256,
    value,
    { encoding: ExpoCrypto.CryptoEncoding.BASE64 },
  );
  return digest.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

// Google opens in an auth session (ASWebAuthenticationSession on iOS, a Custom Tab on Android),
// not the default browser. The default browser backgrounds the app and asks before it opens
// easybizinvoice://, and the first request after iOS resumes the app can fail before it is
// sent. The auth session keeps the app in front and hands back the callback URL itself.
export async function openGoogleBrowser(url: string): Promise<string | null> {
  try {
    const result = await WebBrowser.openAuthSessionAsync(url, googleCallbackUrl, { preferEphemeralSession: false });
    if (result.type !== 'success' || !readExactGoogleReturn(result.url)) return null;
    return result.url;
  } catch (error) {
    // The caller shows this as a cancel, so report the real reason the sheet did not open.
    captureGoogleSignInFailure(error);
    return null;
  }
}
