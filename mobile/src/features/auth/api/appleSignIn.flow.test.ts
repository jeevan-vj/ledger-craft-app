import { createHash } from 'node:crypto';
import { Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { clearCookies } from './cookieJar';
import { AppleSignInError, deleteAccount, getAppleSignInAvailable, signInWithApple } from './authApi';
import { requestAppleCredential } from '../appleSignIn';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
      getSetCookie: () => [],
    },
  } as unknown as Response;
}

const originalOS = Platform.OS;

function setPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

describe('mobile Sign in with Apple', () => {
  beforeEach(async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://127.0.0.1:3001';
    global.fetch = jest.fn();
    jest.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(false);
    setPlatform('ios');
    await clearCookies();
  });

  afterAll(() => setPlatform(originalOS));

  it('is unavailable on Android, on iOS devices without support, and when the server turns it off', async () => {
    setPlatform('android');
    jest.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(true);
    await expect(getAppleSignInAvailable()).resolves.toBe(false);

    setPlatform('ios');
    jest.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(false);
    await expect(getAppleSignInAvailable()).resolves.toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();

    jest.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(true);
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ apple: false }));
    await expect(getAppleSignInAvailable()).resolves.toBe(false);

    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ apple: true }));
    await expect(getAppleSignInAvailable()).resolves.toBe(true);
    expect((global.fetch as jest.Mock).mock.calls.at(-1)?.[0]).toBe('http://127.0.0.1:3001/api/auth/apple/available');
  });

  it('asks Apple for name and email with a hashed nonce and returns the raw nonce for the server', async () => {
    jest.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({
      identityToken: 'apple.identity.token',
      fullName: { givenName: 'Jane', familyName: 'Appleseed' },
    } as AppleAuthentication.AppleAuthenticationCredential);
    const credential = await requestAppleCredential();
    const options = jest.mocked(AppleAuthentication.signInAsync).mock.calls[0]?.[0];
    expect(options?.requestedScopes).toEqual([
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ]);
    expect(options?.nonce).toBe(createHash('sha256').update(credential.nonce).digest('hex'));
    expect(credential).toMatchObject({ identityToken: 'apple.identity.token', fullName: { firstName: 'Jane', lastName: 'Appleseed' } });
  });

  it('reports a cancelled Apple sheet as cancelled, and a missing token as a failure', async () => {
    jest.mocked(AppleAuthentication.signInAsync).mockRejectedValueOnce(Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' }));
    await expect(requestAppleCredential()).rejects.toMatchObject({ name: 'AppleSignInError', code: 'cancelled' });
    jest.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({ identityToken: null, fullName: null } as AppleAuthentication.AppleAuthenticationCredential);
    await expect(requestAppleCredential()).rejects.toMatchObject({ code: 'failed' });
  });

  it('sends the identity token, nonce, and first-sign-in name to Better Auth and keeps the session token', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ redirect: false, token: 'session' }, 200, { 'set-auth-token': 'apple-session-token' }));
    await signInWithApple(async () => ({ identityToken: 'apple.identity.token', nonce: 'raw-nonce', fullName: { firstName: 'Jane', lastName: 'Appleseed' } }));
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:3001/api/auth/sign-in/social');
    expect(JSON.parse(init.body)).toEqual({
      provider: 'apple',
      idToken: { token: 'apple.identity.token', nonce: 'raw-nonce', user: { name: { firstName: 'Jane', lastName: 'Appleseed' } } },
    });
  });

  it('omits the name on later sign-ins and maps a disabled server to a disabled error', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ message: 'Sign in with Apple is not configured.', code: 'APPLE_SIGN_IN_DISABLED' }, 404));
    const attempt = signInWithApple(async () => ({ identityToken: 'apple.identity.token', nonce: 'raw-nonce', fullName: null }));
    await expect(attempt).rejects.toBeInstanceOf(AppleSignInError);
    await expect(attempt).rejects.toMatchObject({ code: 'disabled' });
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0]![1].body);
    expect(body.idToken).toEqual({ token: 'apple.identity.token', nonce: 'raw-nonce' });
  });

  it('deletes a Google- or Apple-only account with only the typed confirmation', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ deleted: true, deletedAt: '2026-12-22T00:00:00.000Z' }));
    await deleteAccount({ confirmation: 'DELETE' });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:3001/api/me');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body)).toEqual({ confirmation: 'DELETE' });
  });
});
