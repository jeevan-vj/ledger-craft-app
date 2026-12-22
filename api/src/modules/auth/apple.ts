import { getAppleSignInConfig } from '../../env';
import { appleBooleanClaim, verifyAppleIdToken } from './apple-id-token';

export const applePrivateRelayDomain = 'privaterelay.appleid.com';

type AppleTokenInput = {
  idToken?: string | null;
  /** Apple sends the name only on the first authorisation, in the client body. */
  user?: { name?: { firstName?: string; lastName?: string }; email?: string };
};

/** Verified Apple claims, or null when the token, email, or subject is unusable. */
export async function verifiedAppleClaims(idToken: string | null | undefined, nonce?: string): Promise<Record<string, unknown> | null> {
  const config = getAppleSignInConfig();
  if (!config || !idToken) return null;
  const payload = await verifyAppleIdToken(idToken, { audiences: config.audiences, nonce });
  if (!payload || !appleBooleanClaim(payload.email_verified)) return null;
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) return null;
  return payload;
}

export function isApplePrivateRelayEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${applePrivateRelayDomain}`);
}

function displayName(token: AppleTokenInput, email: string): string {
  const first = token.user?.name?.firstName?.trim() ?? '';
  const last = token.user?.name?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  if (full) return full;
  // A private relay address has a random local part; it is not a name.
  if (isApplePrivateRelayEmail(email)) return 'Owner';
  return email.split('@')[0] || 'Owner';
}

export async function appleProfileFromIdToken(token: AppleTokenInput) {
  const payload = await verifiedAppleClaims(token.idToken);
  if (!payload || typeof payload.email !== 'string') return null;
  const email = payload.email;
  const name = displayName(token, email);
  const aud = Array.isArray(payload.aud) ? String(payload.aud[0] ?? '') : String(payload.aud);
  return {
    user: { name, email, emailVerified: true },
    data: {
      aud,
      email,
      email_verified: true as const,
      is_private_email: appleBooleanClaim(payload.is_private_email) || isApplePrivateRelayEmail(email),
      exp: Number(payload.exp),
      iat: typeof payload.iat === 'number' ? payload.iat : 0,
      iss: String(payload.iss),
      name,
      picture: '',
      real_user_status: typeof payload.real_user_status === 'number' ? payload.real_user_status : 0,
      sub: String(payload.sub),
    },
  };
}

export function appleSocialProviders() {
  const config = getAppleSignInConfig();
  if (!config) return undefined;
  return {
    apple: {
      clientId: config.clientId,
      // Native identity-token sign-in only; the web redirect flow is not offered.
      clientSecret: '',
      appBundleIdentifier: config.audiences[0],
      audience: config.audiences,
      verifyIdToken: async (token: string, nonce?: string) => Boolean(await verifiedAppleClaims(token, nonce)),
      getUserInfo: appleProfileFromIdToken,
    },
  };
}
