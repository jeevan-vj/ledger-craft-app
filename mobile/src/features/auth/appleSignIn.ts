import { Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as ExpoCrypto from 'expo-crypto';
import { randomGoogleSecret } from './googleSignIn';

export class AppleSignInError extends Error {
  constructor(message: string, readonly code: 'cancelled' | 'disabled' | 'failed') {
    super(message);
    this.name = 'AppleSignInError';
  }
}

export type AppleCredential = {
  identityToken: string;
  /** The raw nonce. Apple receives its SHA-256 digest and echoes that in the token. */
  nonce: string;
  fullName: { firstName?: string; lastName?: string } | null;
};

/** Sign in with Apple is offered on iOS devices that support it. */
export async function isAppleSignInAvailableOnDevice(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

function isCancelled(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'ERR_REQUEST_CANCELED');
}

function nameParts(fullName: AppleAuthentication.AppleAuthenticationFullName | null): AppleCredential['fullName'] {
  const firstName = fullName?.givenName?.trim() || undefined;
  const lastName = fullName?.familyName?.trim() || undefined;
  return firstName || lastName ? { firstName, lastName } : null;
}

/** Shows the native Apple sheet and returns the identity token with its nonce. */
export async function requestAppleCredential(): Promise<AppleCredential> {
  const nonce = await randomGoogleSecret();
  const hashedNonce = await ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, nonce);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
  } catch (error) {
    if (isCancelled(error)) throw new AppleSignInError('Sign in with Apple was cancelled.', 'cancelled');
    throw new AppleSignInError('Sign in with Apple did not finish. Try again.', 'failed');
  }
  if (!credential.identityToken) {
    throw new AppleSignInError('Sign in with Apple did not finish. Try again.', 'failed');
  }
  return { identityToken: credential.identityToken, nonce, fullName: nameParts(credential.fullName) };
}
