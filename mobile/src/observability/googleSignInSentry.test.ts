import { AuthApiError, GoogleSignInError } from '@/features/auth/api/authApi';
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
});
