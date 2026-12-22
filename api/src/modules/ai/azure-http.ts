/**
 * Workers-native HTTP helpers shared by the Azure adapters. No Node-only APIs.
 * Error messages name environment variables, never their values.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

export class AiProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiProviderConfigError';
  }
}

/** Parses a provider base URL. Requires https://, except plain http on localhost for local tests. */
export function parseServiceEndpoint(raw: string | undefined, variable: string): URL {
  const value = raw?.trim();
  if (!value) throw new AiProviderConfigError(`${variable} is required`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AiProviderConfigError(`${variable} must be a valid URL`);
  }
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !local) {
    throw new AiProviderConfigError(`${variable} must use https:// (http:// is allowed only for localhost or 127.0.0.1)`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new AiProviderConfigError(`${variable} must be a base resource URL without credentials, query, or fragment`);
  }
  return url;
}

/** Path of a base URL without trailing slashes ("" for the origin root). */
export function basePath(url: URL): string {
  return url.pathname.replace(/\/+$/, '');
}

export function requiredSecret(raw: string | undefined, variable: string): string {
  const value = raw?.trim();
  if (!value) throw new AiProviderConfigError(`${variable} is required`);
  return value;
}

export function validApiVersion(raw: string | undefined, fallback: string, variable: string): string {
  const value = raw?.trim() || fallback;
  if (!/^\d{4}-\d{2}-\d{2}(?:-preview)?$/.test(value)) {
    throw new AiProviderConfigError(`${variable} must look like YYYY-MM-DD or YYYY-MM-DD-preview`);
  }
  return value;
}

/** Resolves after `ms`, or rejects as soon as the signal aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Races a promise against a signal so adapters stop waiting even when fetch ignores the signal. */
export function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/**
 * One controller per call: aborts on the parent signal or after `timeoutMs`.
 * `timedOut()` distinguishes the adapter's own deadline from a caller cancel.
 */
export function deadline(timeoutMs: number, parent?: AbortSignal) {
  const controller = new AbortController();
  let expired = false;
  const onParent = () => controller.abort();
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener('abort', onParent, { once: true });
  const timer = setTimeout(() => { expired = true; controller.abort(); }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => expired,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParent);
    },
  };
}

/** Retry-After in ms (seconds, HTTP date, or Azure's retry-after-ms), clamped to [min, max]. */
export function retryAfterMs(headers: Headers, fallbackMs: number, minMs: number, maxMs: number, now = Date.now()): number {
  const clamp = (value: number) => Math.min(maxMs, Math.max(minMs, Math.round(value)));
  const millis = Number(headers.get('retry-after-ms'));
  if (headers.has('retry-after-ms') && Number.isFinite(millis) && millis >= 0) return clamp(millis);
  const header = headers.get('retry-after')?.trim();
  if (header) {
    if (/^\d+(?:\.\d+)?$/.test(header)) return clamp(Number(header) * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return clamp(date - now);
  }
  return clamp(fallbackMs);
}

/**
 * Releases an unread upstream body without reading (or exposing) its contents.
 * Not awaited: cancelling one branch of a tee'd body resolves only when every branch closes.
 */
export function discardBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // Already consumed or locked.
  }
}

const MAX_RESPONSE_CHARS = 2_000_000;

/** Reads a JSON body; returns undefined for malformed or oversized bodies instead of echoing them. */
export async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const text = await raceAbort(response.text(), signal);
  if (text.length > MAX_RESPONSE_CHARS) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Reads at most `maxBytes` of an error body as JSON, then releases the rest.
 * For classifying upstream errors only: callers must never log or echo the result.
 * Returns undefined for an oversized, malformed, or unreadable body.
 */
export async function readBoundedErrorJson(response: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await raceAbort(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) return undefined;
      chunks.push(value);
    }
  } catch {
    return undefined;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}
