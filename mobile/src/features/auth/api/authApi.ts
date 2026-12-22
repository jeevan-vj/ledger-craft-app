import { z } from 'zod';
import {
  clearPendingGoogleSignIn,
  googleCallbackKind,
  googleCallbackUrl,
  googlePendingTtlMs,
  googleSignInErrorMessage,
  loadPendingGoogleSignIn,
  openGoogleBrowser,
  randomGoogleSecret,
  readExactGoogleReturn,
  savePendingGoogleSignIn,
  sha256Base64Url,
} from '../googleSignIn';
import { AppleSignInError, isAppleSignInAvailableOnDevice, requestAppleCredential, type AppleCredential } from '../appleSignIn';
import { captureGoogleSignInFailure } from '@/observability/sentry';
import { apiBase, apiFetch, apiRequest, AuthApiError, clearSessionCookies, parseError, rejectFailedResponse } from './http';

export { AuthApiError };

const meResponseSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    email: z.string().email(),
    name: z.string().min(1),
    /** False for Google- or Apple-only users. Older servers omit it. */
    hasPassword: z.boolean().optional(),
  }),
  organisation: z.object({
    id: z.string().uuid(),
    name: z.string().min(1),
  }),
  membership: z.object({
    role: z.enum(['owner', 'admin', 'accountant', 'member', 'read_only']),
  }),
  permissions: z.array(z.string()).default([]),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

const accountSessionSchema = z.object({
  token: z.string().min(1), createdAt: z.coerce.date(), updatedAt: z.coerce.date(), expiresAt: z.coerce.date(),
  ipAddress: z.string().nullable().optional(), userAgent: z.string().nullable().optional(), current: z.boolean(),
});
export type AccountSession = z.infer<typeof accountSessionSchema>;

export function authErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message);
    if (
      message.includes('supabase.co') ||
      message.includes('Headers') ||
      message.trim().startsWith('{') ||
      message.includes('_bodyInit')
    ) {
      return "Couldn't reach the account service. Make sure the API is running on port 3001.";
    }
    return message;
  }
  return 'Something went wrong.';
}

export async function getMe(): Promise<MeResponse | null> {
  const response = await apiFetch('/api/me', { method: 'GET' });
  if (response.status === 401) {
    // A server-revoked/expired SecureStore cookie must not trap startup in an
    // unauthorized retry loop. Keep offline credentials, but clear confirmed-invalid ones.
    await clearSessionCookies();
    return null;
  }
  if (!response.ok) {
    await rejectFailedResponse(response);
  }
  return meResponseSchema.parse(await response.json());
}

export async function requestPasswordReset(email: string): Promise<void> {
  await apiRequest('/api/auth/request-password-reset', {
    method: 'POST',
    body: JSON.stringify({ email, redirectTo: 'easybizinvoice://reset-password' }),
  });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await apiRequest('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
  await clearSessionCookies();
}

export async function listAccountSessions(): Promise<AccountSession[]> {
  return z.array(accountSessionSchema).parse(await apiRequest('/api/me/sessions'));
}

export async function revokeAccountSession(token: string): Promise<void> {
  await apiRequest('/api/me/sessions/revoke', { method: 'POST', body: JSON.stringify({ token }) });
}

export async function revokeOtherSessions(): Promise<void> {
  await apiRequest('/api/me/sessions/revoke-others', { method: 'POST', body: '{}' });
}

export async function revokeAllSessions(): Promise<void> {
  await apiRequest('/api/me/sessions/revoke-all', { method: 'POST', body: '{}' });
  await clearSessionCookies();
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: true }) });
}

export async function changeEmail(newEmail: string): Promise<void> {
  await apiRequest('/api/auth/change-email', { method: 'POST', body: JSON.stringify({ newEmail, callbackURL: 'easybizinvoice://settings/security' }) });
}

export async function signUpEmail(input: {
  name: string;
  email: string;
  password: string;
}): Promise<void> {
  await apiRequest('/api/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export class GoogleSignInError extends Error {
  constructor(message: string, readonly code: 'cancelled' | 'denied' | 'disabled' | 'failed') {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

const authProvidersSchema = z.object({ google: z.boolean() }).strict();

export async function getAuthProviders(): Promise<{ google: boolean }> {
  const response = await apiFetch('/api/auth/providers');
  if (!response.ok) return { google: false };
  const parsed = authProvidersSchema.safeParse(await response.json());
  return parsed.success ? parsed.data : { google: false };
}

const inflightGoogleReturns = new Map<string, Promise<boolean>>();

type SettledGoogleReturn = { expiresAt: number; ok: true } | { expiresAt: number; ok: false; error: unknown };

const settledGoogleReturns = new Map<string, SettledGoogleReturn>();

function googleReturnKey(url: string): string | null {
  const callback = readExactGoogleReturn(url);
  if (!callback) return null;
  if (callback.error) return `error:${callback.error}:${callback.state ?? ''}`;
  if (!callback.code || !callback.state) return null;
  return `code:${callback.code}:${callback.state}`;
}

async function exchangeGoogleReturn(url: string): Promise<boolean> {
  const callback = readExactGoogleReturn(url);
  if (!callback) return false;
  const message = googleSignInErrorMessage(callback.error, callback.errorDescription);
  if (message) {
    await clearPendingGoogleSignIn();
    const error = new GoogleSignInError(message, googleCallbackKind(callback.error, callback.errorDescription) ?? 'failed');
    captureGoogleSignInFailure(error);
    throw error;
  }
  const pending = await loadPendingGoogleSignIn();
  if (!pending || !callback.code || callback.state !== pending.state) return false;
  const exchange = () => apiFetch('/api/auth/google/mobile-session', {
    method: 'POST',
    body: JSON.stringify({ code: callback.code, state: callback.state, verifier: pending.verifier }),
  });
  let response: Response;
  try {
    response = await exchange();
  } catch (error) {
    // Status 0 means fetch threw before any response, as on the first request after the app
    // comes back to the foreground. Usually the request never left the phone, so try once more.
    // If it did reach the server and only the reply was lost, the retry is refused as an
    // expired sign-in, which shows "Google sign-in did not finish. Try again."
    if (!(error instanceof AuthApiError) || error.status !== 0) throw error;
    response = await exchange();
  }
  await clearPendingGoogleSignIn();
  if (!response.ok) {
    const parsed = await parseError(response);
    const error = new AuthApiError(parsed.message, response.status, parsed.code, parsed.requestId);
    captureGoogleSignInFailure(error);
    throw error;
  }
  return true;
}

function pruneSettledGoogleReturns(now: number): void {
  for (const [key, value] of settledGoogleReturns) {
    if (value.expiresAt <= now) settledGoogleReturns.delete(key);
  }
}

function rememberGoogleReturn(key: string, outcome: SettledGoogleReturn): void {
  const now = Date.now();
  pruneSettledGoogleReturns(now);
  settledGoogleReturns.set(key, outcome);
}

function replayGoogleReturn(key: string): Promise<boolean> | undefined {
  const found = settledGoogleReturns.get(key);
  if (!found) return undefined;
  if (found.expiresAt <= Date.now()) {
    settledGoogleReturns.delete(key);
    return undefined;
  }
  if (found.ok) return Promise.resolve(true);
  return Promise.reject(found.error);
}

// The in-app browser return is delivered to the waiting sign-in and to the
// navigation listener. The mobile code can be exchanged once.
export function settleGoogleReturn(url: string | null | undefined): Promise<boolean> {
  if (!url) return Promise.resolve(false);
  const key = googleReturnKey(url);
  if (!key) return exchangeGoogleReturn(url);
  const replayed = replayGoogleReturn(key);
  if (replayed) return replayed;
  const existing = inflightGoogleReturns.get(key);
  if (existing) return existing;
  const expiresAt = Date.now() + googlePendingTtlMs;
  const run = exchangeGoogleReturn(url).then(
    (ok) => {
      if (ok) rememberGoogleReturn(key, { ok: true, expiresAt });
      return ok;
    },
    (error: unknown) => {
      rememberGoogleReturn(key, { ok: false, error, expiresAt });
      throw error;
    },
  ).finally(() => {
    inflightGoogleReturns.delete(key);
  });
  inflightGoogleReturns.set(key, run);
  return run;
}

function googleBrowserHandoff(authorizationURL: string): string {
  let origin = apiBase();
  try {
    const redirect = new URL(authorizationURL).searchParams.get('redirect_uri');
    if (redirect) {
      const callback = new URL(redirect);
      const loopback = callback.hostname === 'localhost' || callback.hostname === '127.0.0.1';
      if (callback.pathname === '/api/auth/callback/google' && (callback.protocol === 'https:' || (callback.protocol === 'http:' && loopback))) {
        origin = callback.origin;
      }
    }
  } catch {
    origin = apiBase();
  }
  return `${origin}/api/auth/google/browser?authorizationURL=${encodeURIComponent(authorizationURL)}`;
}

export async function signInWithGoogle(open: (url: string) => Promise<string | null> = openGoogleBrowser): Promise<void> {
  const providers = await getAuthProviders();
  if (!providers.google) throw new GoogleSignInError('Google sign-in is not available.', 'disabled');
  const state = await randomGoogleSecret();
  const verifier = await randomGoogleSecret();
  await savePendingGoogleSignIn({ state, verifier });
  const callbackURL = `${googleCallbackUrl}?state=${encodeURIComponent(state)}`;
  const response = await apiFetch('/api/auth/sign-in/social', {
    method: 'POST',
    body: JSON.stringify({
      provider: 'google',
      callbackURL,
      errorCallbackURL: callbackURL,
      newUserCallbackURL: callbackURL,
      disableRedirect: true,
      additionalData: { verifierHash: await sha256Base64Url(verifier) },
    }),
  });
  if (!response.ok) {
    await clearPendingGoogleSignIn();
    const parsed = await parseError(response);
    if (parsed.code === 'GOOGLE_SIGN_IN_DISABLED') {
      throw new GoogleSignInError('Google sign-in is not available.', 'disabled');
    }
    throw new AuthApiError(parsed.message, response.status, parsed.code, parsed.requestId);
  }
  const body = z.object({ url: z.string().url() }).parse(await response.json());
  const proxy = googleBrowserHandoff(body.url);
  const returned = await open(proxy);
  if (!returned) {
    throw new GoogleSignInError('Google sign-in was cancelled.', 'cancelled');
  }
  if (!(await settleGoogleReturn(returned))) {
    await clearPendingGoogleSignIn();
    throw new GoogleSignInError('Google sign-in did not finish. Try again.', 'failed');
  }
}

export { AppleSignInError };

const appleAvailabilitySchema = z.object({ apple: z.boolean() }).strict();

/** True when this device supports Sign in with Apple and the server accepts it. */
export async function getAppleSignInAvailable(): Promise<boolean> {
  if (!(await isAppleSignInAvailableOnDevice())) return false;
  try {
    const response = await apiFetch('/api/auth/apple/available');
    if (!response.ok) return false;
    const parsed = appleAvailabilitySchema.safeParse(await response.json());
    return parsed.success && parsed.data.apple;
  } catch {
    return false;
  }
}

export async function signInWithApple(request: () => Promise<AppleCredential> = requestAppleCredential): Promise<void> {
  const credential = await request();
  const response = await apiFetch('/api/auth/sign-in/social', {
    method: 'POST',
    body: JSON.stringify({
      provider: 'apple',
      idToken: {
        token: credential.identityToken,
        nonce: credential.nonce,
        // Apple shares the name only on the first sign-in.
        ...(credential.fullName ? { user: { name: credential.fullName } } : {}),
      },
    }),
  });
  if (!response.ok) {
    const parsed = await parseError(response);
    if (parsed.code === 'APPLE_SIGN_IN_DISABLED') {
      throw new AppleSignInError('Sign in with Apple is not available.', 'disabled');
    }
    throw new AuthApiError(parsed.message, response.status, parsed.code, parsed.requestId);
  }
}

export async function signInEmail(input: { email: string; password: string }): Promise<void> {
  await apiRequest('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function signOutSession(): Promise<void> {
  try {
    // apiFetch always sends Content-Type: application/json, and Better Auth parses the body as
    // JSON whenever that header is set. An empty body is rejected with 400 "Invalid JSON in
    // request body", so send an empty JSON object to get the session revoked on the server.
    await apiRequest('/api/auth/sign-out', { method: 'POST', body: '{}' });
  } finally {
    await clearSessionCookies();
  }
}

/** Users without a password (Google or Apple only) send just the typed confirmation. */
export async function deleteAccount(input: { password?: string; confirmation: 'DELETE' }): Promise<{ deleted: true; deletedAt: string }> {
  const response = await apiRequest<{ deleted: true; deletedAt: string }>('/api/me', {
    method: 'DELETE',
    body: JSON.stringify(input),
  });
  await clearSessionCookies();
  return response;
}
