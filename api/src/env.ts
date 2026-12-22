export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

export type AiProviderEnv = {
  OPENAI_API_KEY?: string;
  XAI_API_KEY?: string;
  WORKERS_AI_MODEL?: string;
  AI?: import('./modules/ai/workers-ai').WorkersAiBinding;
  /** 'cloudflare' (default) | 'azure_foundry' | 'openai'. See modules/ai/provider-registry.ts. */
  AI_CHAT_PROVIDER?: string;
  /** 'cloudflare' (default, legacy selection) | 'azure_document_intelligence' | 'openai'. */
  AI_DOCUMENT_PROVIDER?: string;
  AZURE_FOUNDRY_ENDPOINT?: string;
  AZURE_FOUNDRY_API_KEY?: string;
  AZURE_FOUNDRY_CHAT_DEPLOYMENT?: string;
  AZURE_FOUNDRY_API_VERSION?: string;
  AZURE_DOC_INTEL_ENDPOINT?: string;
  AZURE_DOC_INTEL_API_KEY?: string;
  AZURE_DOC_INTEL_API_VERSION?: string;
};

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? '.data/ledgercraft.sqlite';
}

export function getMigrateDatabaseUrl(): string {
  return process.env.DATABASE_MIGRATE_URL ?? requiredEnv('DATABASE_URL');
}

export function getAdminDatabaseUrl(): string | undefined {
  return process.env.DATABASE_ADMIN_URL;
}

export const apiPort = Number(process.env.API_PORT ?? 3001);
export const apiHost = process.env.API_HOST ?? '127.0.0.1';

const DEV_BETTER_AUTH_SECRET = 'dev-only-better-auth-secret-32ch';

export function getBetterAuthSecret(): string {
  if (process.env.BETTER_AUTH_SECRET) {
    return process.env.BETTER_AUTH_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BETTER_AUTH_SECRET is required');
  }
  return DEV_BETTER_AUTH_SECRET;
}

export function getBetterAuthUrl(): string {
  return process.env.BETTER_AUTH_URL ?? 'http://localhost:8080';
}

export function syncGoogleAuthEnv(env: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }): void {
  if (env.GOOGLE_CLIENT_ID) process.env.GOOGLE_CLIENT_ID = env.GOOGLE_CLIENT_ID;
  else delete process.env.GOOGLE_CLIENT_ID;
  if (env.GOOGLE_CLIENT_SECRET) process.env.GOOGLE_CLIENT_SECRET = env.GOOGLE_CLIENT_SECRET;
  else delete process.env.GOOGLE_CLIENT_SECRET;
}

export function getGoogleOAuthCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export const DEFAULT_APPLE_BUNDLE_ID = 'com.easybizinvoice.app';

type AppleAuthEnv = {
  APPLE_SIGN_IN_ENABLED?: string;
  APPLE_BUNDLE_ID?: string;
  APPLE_CLIENT_ID?: string;
};

export function syncAppleAuthEnv(env: AppleAuthEnv): void {
  for (const key of ['APPLE_SIGN_IN_ENABLED', 'APPLE_BUNDLE_ID', 'APPLE_CLIENT_ID'] as const) {
    if (env[key]) process.env[key] = env[key];
    else delete process.env[key];
  }
}

/**
 * Sign in with Apple uses the native identity token, so no client secret is
 * needed. Tokens are accepted for the iOS bundle id and, if set, a web Services
 * ID. Set APPLE_SIGN_IN_ENABLED=false to turn it off.
 */
export function getAppleSignInConfig(): { clientId: string; audiences: string[] } | null {
  if (process.env.APPLE_SIGN_IN_ENABLED?.trim().toLowerCase() === 'false') return null;
  const bundleId = process.env.APPLE_BUNDLE_ID?.trim() || DEFAULT_APPLE_BUNDLE_ID;
  const clientId = process.env.APPLE_CLIENT_ID?.trim() || bundleId;
  const audiences = Array.from(new Set([bundleId, clientId]));
  return { clientId, audiences };
}

export function getBetterAuthTrustedOrigins(): string[] {
  const fromEnv = process.env.BETTER_AUTH_TRUSTED_ORIGINS;
  if (fromEnv) {
    return fromEnv.split(',').map((origin) => origin.trim()).filter(Boolean);
  }
  return [
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://localhost:3001',
    'http://127.0.0.1:3001',
    'http://localhost:8081',
    'http://127.0.0.1:8081',
    'exp://127.0.0.1:8081',
    'easybizinvoice://',
  ];
}
