import { createHash } from 'node:crypto';
import { clearCookies, getCookieHeader } from './cookieJar';
import { GoogleSignInError, settleGoogleReturn, signInWithGoogle } from './authApi';
import { clearPendingGoogleSignIn, loadPendingGoogleSignIn, randomGoogleSecret, savePendingGoogleSignIn, sha256Base64Url } from '../googleSignIn';

function sha256Base64UrlWithNode(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

// Hermes throws ReferenceError "Property 'crypto' doesn't exist" for a bare
// `crypto` identifier. Node's Jest global is the same lookup, so replace it
// with a getter that throws that message.
function hideGlobalCrypto(): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    enumerable: true,
    get() {
      throw new ReferenceError("Property 'crypto' doesn't exist");
    },
  });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else delete (globalThis as { crypto?: unknown }).crypto;
  };
}

function jsonResponse(body: unknown, status = 200, setCookie?: string[]): Response {
  const cookies = setCookie ?? [];
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: {
      get: (name: string) => (name.toLowerCase() === 'set-cookie' ? cookies[0] ?? null : null),
      getSetCookie: () => cookies,
    },
  } as unknown as Response;
}

describe('mobile Google sign-in flow', () => {
  beforeEach(async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://127.0.0.1:3001';
    global.fetch = jest.fn();
    await clearCookies();
    await clearPendingGoogleSignIn();
  });

  it('does not open the browser when Google is disabled', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ google: false }));
    const open = jest.fn();
    await expect(signInWithGoogle(open)).rejects.toMatchObject({ code: 'disabled' });
    expect(open).not.toHaveBeenCalled();
  });

  it('reports a disabled provider response without storing a session', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Google sign-in is not configured.', code: 'GOOGLE_SIGN_IN_DISABLED' }, 404));
    const open = jest.fn();
    await expect(signInWithGoogle(open)).rejects.toBeInstanceOf(GoogleSignInError);
    expect(open).not.toHaveBeenCalled();
    expect(await getCookieHeader()).toBeNull();
  });

  it('treats a closed browser as cancelled and a denied consent as denied', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' }));
    await expect(signInWithGoogle(async () => null)).rejects.toMatchObject({ code: 'cancelled' });
    expect((await loadPendingGoogleSignIn())?.verifier).toEqual(expect.any(String));

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' }));
    await expect(signInWithGoogle(async (url) => {
      const state = new URL(JSON.parse(String((global.fetch as jest.Mock).mock.calls.at(-1)?.[1]?.body)).callbackURL).searchParams.get('state');
      expect(url).toContain('/api/auth/google/browser?authorizationURL=');
      return `easybizinvoice://auth/google?error=access_denied&error_description=The%20user%20denied%20the%20request&state=${state}`;
    })).rejects.toMatchObject({ code: 'denied', message: 'Google sign-in was denied.' });
    expect(await getCookieHeader()).toBeNull();
  });

  it('exchanges the one-time code and stores the session like email sign-in', async () => {
    const authorization = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc';
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: authorization }))
      .mockResolvedValueOnce(jsonResponse({ status: true }, 200, ['better-auth.session_token=sess_google; Max-Age=604800; Path=/; HttpOnly']));
    await signInWithGoogle(async () => {
      const state = new URL(JSON.parse(String((global.fetch as jest.Mock).mock.calls[1][1].body)).callbackURL).searchParams.get('state');
      return `easybizinvoice://auth/google?code=one-time&state=${state}`;
    });
    const exchange = (global.fetch as jest.Mock).mock.calls[2];
    expect(exchange[0]).toBe('http://127.0.0.1:3001/api/auth/google/mobile-session');
    const exchangeBody = JSON.parse(String(exchange[1].body));
    expect(exchangeBody.code).toBe('one-time');
    expect(exchangeBody.verifier).toEqual(expect.any(String));
    expect(await getCookieHeader()).toBe('better-auth.session_token=sess_google');
  });

  it('retries the exchange once when the first request after returning to the app never leaves the phone', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' }))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(jsonResponse({ status: true }, 200, ['better-auth.session_token=sess_retry; Max-Age=604800; Path=/; HttpOnly']));
    await signInWithGoogle(async () => {
      const state = new URL(JSON.parse(String((global.fetch as jest.Mock).mock.calls[1][1].body)).callbackURL).searchParams.get('state');
      return `easybizinvoice://auth/google?code=one-time&state=${state}`;
    });
    const calls = (global.fetch as jest.Mock).mock.calls;
    expect(calls.map((call) => call[0])).toEqual([
      'http://127.0.0.1:3001/api/auth/providers',
      'http://127.0.0.1:3001/api/auth/sign-in/social',
      'http://127.0.0.1:3001/api/auth/google/mobile-session',
      'http://127.0.0.1:3001/api/auth/google/mobile-session',
    ]);
    expect(calls[3][1].body).toBe(calls[2][1].body);
    expect(await getCookieHeader()).toBe('better-auth.session_token=sess_retry');
  });

  it('reports offline when the exchange fails twice without reaching the server', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' }))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(signInWithGoogle(async () => {
      const state = new URL(JSON.parse(String((global.fetch as jest.Mock).mock.calls[1][1].body)).callbackURL).searchParams.get('state');
      return `easybizinvoice://auth/google?code=one-time&state=${state}`;
    })).rejects.toMatchObject({ status: 0 });
    expect((global.fetch as jest.Mock).mock.calls).toHaveLength(4);
  });

  it('continues Google sign-in when the runtime has no global crypto', async () => {
    const restore = hideGlobalCrypto();
    try {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(jsonResponse({ google: true }))
        .mockResolvedValueOnce(jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' }));
      await expect(signInWithGoogle(async () => null)).rejects.toMatchObject({
        code: 'cancelled',
        message: 'Google sign-in was cancelled.',
      });
      const pending = await loadPendingGoogleSignIn();
      expect(pending?.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(pending?.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(pending?.state).not.toBe(pending?.verifier);
      const social = (global.fetch as jest.Mock).mock.calls[1];
      const body = JSON.parse(String(social[1].body)) as { additionalData: { verifierHash: string } };
      expect(body.additionalData.verifierHash).toBe(sha256Base64UrlWithNode(pending!.verifier));
      expect(await getCookieHeader()).toBeNull();
    } finally {
      restore();
    }
  });

  it('hashes the PKCE verifier with SHA-256 when global crypto is missing', async () => {
    const restore = hideGlobalCrypto();
    try {
      const first = await randomGoogleSecret();
      const second = await randomGoogleSecret();
      expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(first).not.toBe(second);
      expect(await sha256Base64Url('abc')).toBe(sha256Base64UrlWithNode('abc'));
      expect(await sha256Base64Url('£')).toBe(sha256Base64UrlWithNode('£'));
      expect(await sha256Base64Url('verifier')).toBe(sha256Base64UrlWithNode('verifier'));
    } finally {
      restore();
    }
  });

  it('finishes when navigation and the waiting sign-in both receive the same Google return', async () => {
    let mobilePosts = 0;
    (global.fetch as jest.Mock).mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.endsWith('/api/auth/providers')) return jsonResponse({ google: true });
      if (url.endsWith('/api/auth/sign-in/social')) {
        return jsonResponse({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc' });
      }
      if (url.endsWith('/api/auth/google/mobile-session')) {
        mobilePosts += 1;
        if (mobilePosts === 1) {
          return jsonResponse({ status: true }, 200, ['better-auth.session_token=sess_google; Max-Age=604800; Path=/; HttpOnly']);
        }
        return jsonResponse({
          message: 'Google sign-in did not finish. Try again.',
          code: 'GOOGLE_SIGN_IN_EXPIRED',
          requestId: 'req_replay',
        }, 401);
      }
      throw new Error(`unexpected ${url}`);
    });

    let returned = '';
    await signInWithGoogle(async () => {
      const social = (global.fetch as jest.Mock).mock.calls.find((call) => String(call[0]).includes('/sign-in/social'));
      const state = new URL(JSON.parse(String(social?.[1]?.body)).callbackURL).searchParams.get('state');
      returned = `easybizinvoice://auth/google?code=one-time&state=${state}`;
      void settleGoogleReturn(returned);
      return returned;
    });
    await expect(settleGoogleReturn(returned)).resolves.toBe(true);

    expect(mobilePosts).toBe(1);
    expect(await getCookieHeader()).toBe('better-auth.session_token=sess_google');
  });

  it('replays a rejected exchange after the first promise has settled', async () => {
    await savePendingGoogleSignIn({ state: 'state-1', verifier: 'verifier-1' });
    let posts = 0;
    (global.fetch as jest.Mock).mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (!url.endsWith('/api/auth/google/mobile-session')) throw new Error(`unexpected ${url}`);
      posts += 1;
      return jsonResponse({
        message: 'Google sign-in did not finish. Try again.',
        code: 'GOOGLE_SIGN_IN_EXPIRED',
        requestId: 'req_replay',
      }, 401);
    });
    const returned = 'easybizinvoice://auth/google?code=one-time&state=state-1';
    await expect(settleGoogleReturn(returned)).rejects.toMatchObject({
      status: 401,
      code: 'GOOGLE_SIGN_IN_EXPIRED',
      requestId: 'req_replay',
    });
    await expect(settleGoogleReturn(returned)).rejects.toMatchObject({
      status: 401,
      code: 'GOOGLE_SIGN_IN_EXPIRED',
      requestId: 'req_replay',
    });
    expect(posts).toBe(1);
  });

  it('opens the browser handoff on the OAuth callback host when the API is on workers.dev', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://ledgercraft-api.example.workers.dev';
    const redirect = 'https://easybiz.iamjeevan.com/api/auth/callback/google';
    const authorization = `https://accounts.google.com/o/oauth2/v2/auth?client_id=test-google-client&redirect_uri=${encodeURIComponent(redirect)}&state=oauth-state`;
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ google: true }))
      .mockResolvedValueOnce(jsonResponse({ url: authorization }));
    let opened = '';
    await expect(signInWithGoogle(async (url) => {
      opened = url;
      return null;
    })).rejects.toMatchObject({ code: 'cancelled' });
    const handoff = new URL(opened);
    expect(handoff.origin).toBe('https://easybiz.iamjeevan.com');
    expect(handoff.pathname).toBe('/api/auth/google/browser');
    expect(new URL(handoff.searchParams.get('authorizationURL') ?? '').searchParams.get('redirect_uri')).toBe(redirect);
  });
});
