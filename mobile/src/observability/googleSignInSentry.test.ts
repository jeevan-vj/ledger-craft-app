import { AuthApiError, GoogleSignInError, settleGoogleReturn } from '@/features/auth/api/authApi';
import { clearPendingGoogleSignIn, savePendingGoogleSignIn } from '@/features/auth/googleSignIn';
import { captureGoogleSignInFailure, googleSignInFailureTags, isGoogleCancellation } from './sentry';

const mockScope = { setTag: jest.fn() };
const mockCapture = jest.fn();

jest.mock('@sentry/react-native', () => ({
  withScope: (callback: (scope: { setTag: jest.Mock }) => void) => callback(mockScope),
  captureException: (...args: unknown[]) => mockCapture(...args),
}));

describe('Google sign-in Sentry reports', () => {
  const previous = process.env.EXPO_PUBLIC_SENTRY_DSN;

  beforeEach(() => {
    mockScope.setTag.mockClear();
    mockCapture.mockClear();
    process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://public@o0.ingest.sentry.io/1';
  });

  afterAll(() => {
    process.env.EXPO_PUBLIC_SENTRY_DSN = previous;
  });

  it('reports a finished-failure with status and request id, and skips cancellation', () => {
    const failure = new AuthApiError('Google sign-in did not finish. Try again.', 401, 'GOOGLE_SIGN_IN_EXPIRED', 'req_replay');
    captureGoogleSignInFailure(failure);
    expect(mockCapture).toHaveBeenCalledWith(failure);
    expect(Object.fromEntries(mockScope.setTag.mock.calls)).toEqual({
      source: 'google-sign-in',
      'google.code': 'GOOGLE_SIGN_IN_EXPIRED',
      'http.status': '401',
      requestId: 'req_replay',
    });
    expect(JSON.stringify(mockScope.setTag.mock.calls)).not.toContain('one-time-code');
    expect(JSON.stringify(mockScope.setTag.mock.calls)).not.toContain('verifier-secret');

    mockCapture.mockClear();
    mockScope.setTag.mockClear();
    captureGoogleSignInFailure(new GoogleSignInError('Google sign-in was cancelled.', 'cancelled'));
    expect(mockCapture).not.toHaveBeenCalled();
    expect(mockScope.setTag).not.toHaveBeenCalled();
    expect(isGoogleCancellation(new GoogleSignInError('Google sign-in was cancelled.', 'cancelled'))).toBe(true);
  });

  it('reports a crypto ReferenceError and stays quiet without a DSN', () => {
    const cryptoError = new ReferenceError("Property 'crypto' doesn't exist");
    expect(googleSignInFailureTags(cryptoError)).toEqual({
      source: 'google-sign-in',
      'google.code': 'ReferenceError',
    });
    captureGoogleSignInFailure(cryptoError);
    expect(mockCapture).toHaveBeenCalledWith(cryptoError);

    process.env.EXPO_PUBLIC_SENTRY_DSN = '';
    mockCapture.mockClear();
    captureGoogleSignInFailure(new GoogleSignInError('Google sign-in did not finish. Try again.', 'failed'));
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('reports a listener exchange once and does not report the replayed 401 again', async () => {
    await clearPendingGoogleSignIn();
    await savePendingGoogleSignIn({ state: 'state-1', verifier: 'verifier-secret' });
    global.fetch = jest.fn(async (input: unknown) => {
      if (!String(input).endsWith('/api/auth/google/mobile-session')) throw new Error(String(input));
      return {
        ok: false,
        status: 401,
        json: async () => ({
          message: 'Google sign-in did not finish. Try again.',
          code: 'GOOGLE_SIGN_IN_EXPIRED',
          requestId: 'req_listener',
        }),
        text: async () => '',
        headers: { get: () => null, getSetCookie: () => [] },
      } as unknown as Response;
    });
    const returned = 'easybizinvoice://auth/google?code=one-time-code&state=state-1';
    const first = await settleGoogleReturn(returned).then(() => null, (error: unknown) => error);
    expect(first).toMatchObject({ status: 401, requestId: 'req_listener', code: 'GOOGLE_SIGN_IN_EXPIRED' });
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockScope.setTag.mock.calls)).not.toContain('one-time-code');
    expect(JSON.stringify(mockScope.setTag.mock.calls)).not.toContain('verifier-secret');

    mockCapture.mockClear();
    const second = await settleGoogleReturn(returned).then(() => null, (error: unknown) => error);
    expect(second).toBe(first);
    expect(mockCapture).not.toHaveBeenCalled();
    captureGoogleSignInFailure(second);
    expect(mockCapture).not.toHaveBeenCalled();
    await clearPendingGoogleSignIn();
  });
});
