import { createSign, generateKeyPairSync } from 'node:crypto';
import { meResponseSchema } from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { authAccounts, organisationMemberships, users } from '../../db/schema/identity';
import { getAppleSignInConfig, getDatabaseUrl, syncAppleAuthEnv } from '../../env';
import { assertLocalDatabaseReachable, withTestDb } from '../../test/harness';
import { createAuth } from './auth';
import { clearAppleJwksCache } from './apple-id-token';

const origin = 'http://localhost:8080';
const appleEnvKeys = ['APPLE_SIGN_IN_ENABLED', 'APPLE_BUNDLE_ID', 'APPLE_CLIENT_ID', 'BETTER_AUTH_TRUSTED_ORIGINS'] as const;
const savedEnv = Object.fromEntries(appleEnvKeys.map((key) => [key, process.env[key]]));

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const appleJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'apple-test-key', alg: 'RS256', use: 'sig' };

function appleIdToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'apple-test-key' });
  const payload = encode({
    aud: 'com.easybizinvoice.app',
    iss: 'https://appleid.apple.com',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 600,
    email_verified: 'true',
    ...claims,
  });
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function cookieHeader(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

function jsonHeaders(extra: Record<string, string> = {}) {
  return { 'Content-Type': 'application/json', Origin: origin, ...extra };
}

function mockAppleKeys() {
  const original = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://appleid.apple.com/auth/keys')) {
      return new Response(JSON.stringify({ keys: [appleJwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return original(input, init);
  });
}

type AppleBody = { token: string; nonce?: string; user?: { name?: { firstName?: string; lastName?: string } } };

function signInWithApple(app: ReturnType<typeof createApp>, idToken: AppleBody) {
  return app.request('/api/auth/sign-in/social', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ provider: 'apple', idToken }),
  });
}

async function withAuthApp(run: (app: ReturnType<typeof createApp>, db: ReturnType<typeof createDb>['db']) => Promise<void>) {
  await assertLocalDatabaseReachable();
  await withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
      await run(app, db);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
}

beforeEach(() => {
  syncAppleAuthEnv({});
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = 'http://localhost:8080,easybizinvoice://';
  mockAppleKeys();
});

afterEach(() => {
  for (const key of appleEnvKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  clearAppleJwksCache();
  vi.restoreAllMocks();
});

describe('Apple sign-in config', () => {
  it('defaults the audience to the iOS bundle id, adds a Services ID, and can be disabled', () => {
    expect(getAppleSignInConfig()).toEqual({ clientId: 'com.easybizinvoice.app', audiences: ['com.easybizinvoice.app'] });
    syncAppleAuthEnv({ APPLE_CLIENT_ID: 'com.easybizinvoice.web' });
    expect(getAppleSignInConfig()?.audiences).toEqual(['com.easybizinvoice.app', 'com.easybizinvoice.web']);
    syncAppleAuthEnv({ APPLE_SIGN_IN_ENABLED: 'false' });
    expect(getAppleSignInConfig()).toBeNull();
  });
});

describe('Sign in with Apple', () => {
  it('reports Apple as enabled, and rejects it after it is disabled', async () => {
    await withAuthApp(async (app) => {
      expect(await (await app.request('/api/auth/apple/available')).json()).toEqual({ apple: true });
      // The Google providers response keeps its shape for shipped clients.
      expect(Object.keys(await (await app.request('/api/auth/providers')).json() as object)).toEqual(['google']);
    });
    syncAppleAuthEnv({ APPLE_SIGN_IN_ENABLED: 'false' });
    await withAuthApp(async (app) => {
      expect(await (await app.request('/api/auth/apple/available')).json()).toEqual({ apple: false });
      const response = await signInWithApple(app, { token: appleIdToken({ sub: 'apple-disabled', email: 'x@example.com' }) });
      expect(response.status).toBe(404);
    });
  });

  it('rejects the web redirect flow because only the native identity token is supported', async () => {
    await withAuthApp(async (app) => {
      const response = await app.request('/api/auth/sign-in/social', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ provider: 'apple', callbackURL: `${origin}/auth/callback`, disableRedirect: true }),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'APPLE_ID_TOKEN_REQUIRED' });
    });
  });

  it('creates a user with the first-sign-in name, provisions an organisation, and keeps the name on later sign-ins', async () => {
    await withAuthApp(async (app, db) => {
      const email = `apple-${crypto.randomUUID()}@example.com`;
      const nonce = crypto.randomUUID();
      const first = await signInWithApple(app, {
        token: appleIdToken({ sub: 'apple-subject-new', email, nonce }),
        nonce,
        user: { name: { firstName: 'Jane', lastName: 'Appleseed' } },
      });
      expect(first.status).toBe(200);
      expect(first.headers.get('set-auth-token')).toBeTruthy();

      const [user] = await db.select().from(users).where(eq(users.email, email));
      expect(user?.name).toBe('Jane Appleseed');
      expect(user?.emailVerified).toBe(true);
      const accounts = await db.select().from(authAccounts).where(eq(authAccounts.userId, user!.id));
      expect(accounts.map((account) => [account.providerId, account.accountId])).toEqual([['apple', 'apple-subject-new']]);
      expect(await db.select().from(organisationMemberships).where(eq(organisationMemberships.userId, user!.id))).toHaveLength(1);

      const me = await app.request('/api/me', { headers: { Cookie: cookieHeader(first), Origin: origin } });
      expect(me.status).toBe(200);
      const session = meResponseSchema.parse(await me.json());
      expect(session.user).toMatchObject({ id: user!.id, email, name: 'Jane Appleseed', hasPassword: false });

      const bearer = await app.request('/api/me', { headers: { Authorization: `Bearer ${first.headers.get('set-auth-token')}` } });
      expect(bearer.status).toBe(200);

      // Apple sends the name only once; a later sign-in must not reset it.
      const again = await signInWithApple(app, { token: appleIdToken({ sub: 'apple-subject-new', email }) });
      expect(again.status).toBe(200);
      const people = await db.select().from(users).where(eq(users.email, email));
      expect(people.map((person) => [person.id, person.name])).toEqual([[user!.id, 'Jane Appleseed']]);
    });
  });

  it('accepts a private relay email and does not use its random local part as the name', async () => {
    await withAuthApp(async (app, db) => {
      const email = `${crypto.randomUUID().slice(0, 10)}@privaterelay.appleid.com`;
      const response = await signInWithApple(app, {
        token: appleIdToken({ sub: 'apple-subject-relay', email, is_private_email: 'true' }),
      });
      expect(response.status).toBe(200);
      const [user] = await db.select().from(users).where(eq(users.email, email));
      expect(user?.name).toBe('Owner');
    });
  });

  it('links a verified Apple email to an unverified password user and removes the password and old sessions', async () => {
    await withAuthApp(async (app, db) => {
      const email = `link-apple-${crypto.randomUUID()}@example.com`;
      const signUp = await app.request('/api/auth/sign-up/email', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ name: 'Password Owner', email, password: 'password123' }),
      });
      expect(signUp.status).toBe(200);
      const [before] = await db.select().from(users).where(eq(users.email, email));
      expect(before?.emailVerified).toBe(false);

      const response = await signInWithApple(app, { token: appleIdToken({ sub: 'apple-subject-link', email }) });
      expect(response.status).toBe(200);

      const people = await db.select().from(users).where(eq(users.email, email));
      expect(people.map((person) => person.id)).toEqual([before!.id]);
      const accounts = await db.select().from(authAccounts).where(eq(authAccounts.userId, before!.id));
      expect(accounts.map((account) => account.providerId)).toEqual(['apple']);
      expect((await app.request('/api/me', { headers: { Cookie: cookieHeader(signUp), Origin: origin } })).status).toBe(401);
      expect((await app.request('/api/auth/sign-in/email', {
        method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ email, password: 'password123' }),
      })).status).toBe(401);
      expect((await app.request('/api/me', { headers: { Cookie: cookieHeader(response), Origin: origin } })).status).toBe(200);
    });
  });

  it('rejects a token for another app, a bad nonce, an expired token, and an unverified email without creating a user', async () => {
    await withAuthApp(async (app, db) => {
      const email = `reject-apple-${crypto.randomUUID()}@example.com`;
      const attempts: AppleBody[] = [
        { token: appleIdToken({ sub: 'apple-reject', email, aud: 'com.attacker.app' }) },
        { token: appleIdToken({ sub: 'apple-reject', email, nonce: 'expected' }), nonce: 'different' },
        { token: appleIdToken({ sub: 'apple-reject', email, exp: Math.floor(Date.now() / 1000) - 60 }) },
        { token: appleIdToken({ sub: 'apple-reject', email, email_verified: 'false' }) },
        { token: `${appleIdToken({ sub: 'apple-reject', email }).slice(0, -4)}AAAA` },
      ];
      for (const attempt of attempts) {
        const response = await signInWithApple(app, attempt);
        expect(response.status).toBe(401);
      }
      expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0);
    });
  });

  it('lets an Apple-only user delete the account by typing DELETE, without a password', async () => {
    await withAuthApp(async (app, db) => {
      const email = `apple-delete-${crypto.randomUUID()}@example.com`;
      const response = await signInWithApple(app, { token: appleIdToken({ sub: 'apple-subject-delete', email }) });
      expect(response.status).toBe(200);
      const headers = jsonHeaders({ Cookie: cookieHeader(response) });
      const deleted = await app.request('/api/me', { method: 'DELETE', headers, body: JSON.stringify({ confirmation: 'DELETE' }) });
      expect(deleted.status).toBe(200);
      expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0);
      expect(await db.select().from(authAccounts).where(eq(authAccounts.accountId, 'apple-subject-delete'))).toHaveLength(0);
    });
  });
});
