import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as sentry from '@/observability/sentry';
import { clearPendingGoogleSignIn, googleCallbackUrl, googleSignInErrorMessage, loadPendingGoogleSignIn, openGoogleBrowser, readExactGoogleReturn, savePendingGoogleSignIn } from './googleSignIn';
import { settleGoogleReturn } from './api/authApi';
import { clearCookies, getCookieHeader } from './api/cookieJar';

describe('google callback parsing', () => {
  it('matches only the exact return path and maps denied and state mismatch', () => {
    expect(readExactGoogleReturn('easybizinvoice://auth/google?code=one&state=two')?.code).toBe('one');
    expect(readExactGoogleReturn('easybizinvoice://auth/googleish?cookie=secret')).toBeNull();
    expect(readExactGoogleReturn('easybizinvoice://auth/google/extra?code=one')).toBeNull();
    expect(googleSignInErrorMessage('access_denied', null)).toBe('Google sign-in was cancelled.');
    expect(googleSignInErrorMessage('access_denied', 'The user denied the request')).toBe('Google sign-in was denied.');
    expect(googleSignInErrorMessage('state_mismatch', null)).toBe('Google sign-in did not finish. Try again.');
  });

  it('does not store a session from a cold-start URL', async () => {
    await clearPendingGoogleSignIn();
    await clearCookies();
    global.fetch = jest.fn();
    await expect(settleGoogleReturn('easybizinvoice://auth/google?cookie=better-auth.session_token%3Dsecret')).resolves.toBe(false);
    await expect(settleGoogleReturn('easybizinvoice://auth/google?code=planted&state=attacker')).resolves.toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(await getCookieHeader()).toBeNull();
  });

  it('refuses a return whose state does not match the one stored before the browser opened', async () => {
    await clearCookies();
    global.fetch = jest.fn();
    await savePendingGoogleSignIn({ state: 'expected-state', verifier: 'verifier' });
    await expect(settleGoogleReturn('easybizinvoice://auth/google?code=one&state=other-state')).resolves.toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(await getCookieHeader()).toBeNull();
    await clearPendingGoogleSignIn();
  });

  it('drops a pending verifier only after its expiry', async () => {
    await savePendingGoogleSignIn({ state: 'still-good', verifier: 'verifier', expiresAt: Date.now() + 60_000 });
    expect((await loadPendingGoogleSignIn())?.state).toBe('still-good');
    await savePendingGoogleSignIn({ state: 'stale', verifier: 'verifier', expiresAt: Date.now() - 1 });
    expect(await loadPendingGoogleSignIn()).toBeNull();
  });
});

describe('openGoogleBrowser', () => {
  // Opening Google with Linking.openURL hands it to the default browser (often Chrome), which
  // backgrounds the app and asks "This site is trying to open another application". The first
  // request after iOS resumes the app then fails before it is sent, so the sign-in never finishes.
  // An auth session keeps the app in the foreground and returns the callback URL directly.
  const openAuthSession = WebBrowser.openAuthSessionAsync as jest.Mock;

  beforeEach(() => {
    openAuthSession.mockReset();
  });

  it('opens an in-app auth session for the app callback and returns its URL', async () => {
    const openURL = jest.spyOn(Linking, 'openURL');
    openAuthSession.mockResolvedValue({ type: 'success', url: 'easybizinvoice://auth/google?code=c&state=s' });
    await expect(openGoogleBrowser('https://api.example/api/auth/google/browser?x=1')).resolves.toBe('easybizinvoice://auth/google?code=c&state=s');
    expect(openAuthSession).toHaveBeenCalledWith('https://api.example/api/auth/google/browser?x=1', googleCallbackUrl, expect.objectContaining({ preferEphemeralSession: false }));
    expect(openURL).not.toHaveBeenCalled();
    openURL.mockRestore();
  });

  it.each([{ type: 'cancel' }, { type: 'dismiss' }, { type: 'success', url: 'easybizinvoice://somewhere-else' }])('returns null when the session ends with %o', async (result) => {
    openAuthSession.mockResolvedValue(result);
    await expect(openGoogleBrowser('https://api.example/x')).resolves.toBeNull();
  });

  it('returns null when the auth session cannot open, and reports why', async () => {
    const capture = jest.spyOn(sentry, 'captureGoogleSignInFailure').mockImplementation(() => undefined);
    const failure = new Error('WebBrowser is already open, only one can be open at a time');
    openAuthSession.mockRejectedValue(failure);
    await expect(openGoogleBrowser('https://api.example/x')).resolves.toBeNull();
    expect(capture).toHaveBeenCalledWith(failure);
    capture.mockRestore();
  });

  it('does not report an ordinary cancel', async () => {
    const capture = jest.spyOn(sentry, 'captureGoogleSignInFailure').mockImplementation(() => undefined);
    openAuthSession.mockResolvedValue({ type: 'cancel' });
    await expect(openGoogleBrowser('https://api.example/x')).resolves.toBeNull();
    expect(capture).not.toHaveBeenCalled();
    capture.mockRestore();
  });
});
