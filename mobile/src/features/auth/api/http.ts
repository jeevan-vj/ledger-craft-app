import { captureApiError } from '@/observability/sentry';
import { shouldReportApiStatus } from '@/observability/sentryOptions';
import { clearCookies, getCookieHeader, rememberSessionToken, rememberSetCookie } from './cookieJar';
import { Platform } from 'react-native';

export class AuthApiError extends Error {
  readonly code?: string;
  readonly requestId?: string;
  readonly conversationId?: string;

  constructor(
    message: string,
    readonly status: number,
    code?: string,
    requestId?: string,
    conversationId?: string,
  ) {
    super(message);
    this.name = 'AuthApiError';
    this.code = code;
    this.requestId = requestId;
    this.conversationId = conversationId;
  }
}

export function apiBase(): string {
  return (process.env.EXPO_PUBLIC_API_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
}

function requestOrigin(): string {
  return process.env.EXPO_PUBLIC_APP_ORIGIN ?? 'http://127.0.0.1:8081';
}

export const OFFLINE_MESSAGE = 'Check your connection and try again.';

export function apiCredentials(platform: string = Platform.OS): RequestCredentials {
  return platform === 'web' ? 'include' : 'omit';
}

function friendlyStatus(status: number): string {
  if (status === 0 || status === 502 || status === 503) {
    return "Can't reach the account service. Make sure the API is running on port 3001.";
  }
  return `Request failed (${status})`;
}

export async function parseError(response: Response): Promise<{
  message: string;
  code?: string;
  requestId?: string;
  conversationId?: string;
}> {
  try {
    const body = (await response.json()) as {
      error?: { message?: string; code?: string; requestId?: string; conversationId?: string };
      message?: string;
      code?: string;
      requestId?: string;
    };
    const requestId = body.error?.requestId ?? body.requestId;
    const code = body.error?.code ?? body.code;
    const conversationId = body.error?.conversationId;
    return {
      message: body.error?.message ?? body.message ?? friendlyStatus(response.status),
      code: typeof code === 'string' && code.trim() ? code : undefined,
      requestId: typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined,
      conversationId: typeof conversationId === 'string' && conversationId.trim() ? conversationId : undefined,
    };
  } catch {
    return { message: friendlyStatus(response.status) };
  }
}

export async function rejectFailedResponse(response: Response): Promise<never> {
  const parsed = await parseError(response);
  const error = new AuthApiError(parsed.message, response.status, parsed.code, parsed.requestId, parsed.conversationId);
  if (shouldReportApiStatus(response.status)) {
    captureApiError(error, response.status, parsed.requestId);
  }
  throw error;
}

function mergeHeaders(init?: RequestInit): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: requestOrigin(),
  };
  const extra = init?.headers;
  if (extra && typeof extra === 'object' && !Array.isArray(extra) && !(extra instanceof Headers)) {
    Object.assign(headers, extra);
  }
  return headers;
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const cookie = Platform.OS === 'web' ? null : await getCookieHeader();
  const headers = mergeHeaders(init);
  if (cookie) {
    headers.Cookie = cookie;
  }

  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      credentials: apiCredentials(),
      ...init,
      headers,
    });
  } catch {
    const error = new AuthApiError(OFFLINE_MESSAGE, 0);
    captureApiError(error, 0);
    throw error;
  }

  if (Platform.OS !== 'web') await rememberSetCookie(response.headers);
  const authToken = response.headers?.get?.('set-auth-token');
  if (authToken && Platform.OS !== 'web') {
    await rememberSessionToken(authToken);
  }
  return response;
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (response.status === 204) {
    return undefined as T;
  }
  if (!response.ok) {
    await rejectFailedResponse(response);
  }
  try {
    return (await response.json()) as T;
  } catch {
    return undefined as T;
  }
}

function publicHeaders(init?: RequestInit): Record<string, string> {
  const headers = mergeHeaders(init);
  delete headers.Cookie;
  delete headers.cookie;
  delete headers.Authorization;
  delete headers.authorization;
  return headers;
}

/** Token-only public document read. No session cookie, auth header, or cookie storage. */
export async function publicApiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = publicHeaders(init);
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      ...init,
      credentials: 'omit',
      headers,
    });
  } catch {
    const error = new AuthApiError(OFFLINE_MESSAGE, 0);
    captureApiError(error, 0);
    throw error;
  }

  if (response.status === 204) {
    return undefined as T;
  }
  if (!response.ok) {
    await rejectFailedResponse(response);
  }
  try {
    return (await response.json()) as T;
  } catch {
    return undefined as T;
  }
}

export async function clearSessionCookies(): Promise<void> {
  await clearCookies();
}
