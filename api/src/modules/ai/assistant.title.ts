import type { Database } from '../../db/client';
import { withOrganisationTx } from '../auth/bind-organisation';
import { commitInitialAssistantTitle } from './assistant.store';
import { ASSISTANT_WORKERS_AI_MODEL, isWorkersAiLimitError, type WorkersAiBinding } from './workers-ai';

export const ASSISTANT_TITLE_MAX = 72;
const TITLE_ATTEMPTS = 3;
const TITLE_TIMEOUT_MS = 8_000;
const TITLE_BACKOFF_MS = [40, 120];

export function fallbackAssistantTitle(message: string): string {
  const line = message.split(/\r?\n/, 1)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  return line.slice(0, ASSISTANT_TITLE_MAX).trim();
}

export function titleFromModelText(raw: string): string | null {
  const text = raw.split(/\r?\n/, 1)[0]?.replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ').trim() ?? '';
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower === 'assistant' || lower === 'new thread') return null;
  if (/^(error|exception)\b/i.test(text)) return null;
  if (/\b(401|403|429|500|502|503|504)\b/.test(text)) return null;
  if (/quota|unauthorized|forbidden|stack trace|workers ai/i.test(text)) return null;
  if (text.startsWith('{') || text.startsWith('[')) return null;
  const cut = text.slice(0, ASSISTANT_TITLE_MAX).trim();
  if (!cut || cut.toLowerCase() === 'assistant' || cut.toLowerCase() === 'new thread') return null;
  return cut;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`;
  if (typeof error === 'object' && error !== null) {
    try { return JSON.stringify(error); } catch { return ''; }
  }
  return String(error);
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { status?: unknown; statusCode?: unknown };
  const status = record.status ?? record.statusCode;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

export function titleFailureKind(error: unknown): 'refusal' | 'terminal' | 'transient' {
  const status = statusOf(error);
  const text = errorText(error);
  if (
    status === 401 || status === 403 || status === 429
    || isWorkersAiLimitError(error)
    || /\b(401|403)\b|quota|unauthorized|forbidden/i.test(text)
  ) {
    return 'refusal';
  }
  if (status === 408 || status === 503 || status === 504 || /timeout|timed out|unavailable|\babort/i.test(text)) {
    return 'terminal';
  }
  return 'transient';
}

function responseText(response: unknown): string {
  if (typeof response === 'string') return response;
  if (!response || typeof response !== 'object') return '';
  const body = response as { response?: unknown; result?: { response?: unknown }; text?: unknown };
  const nested = body.result && typeof body.result === 'object' ? body.result.response : undefined;
  const value = body.response ?? nested ?? body.text;
  return typeof value === 'string' ? value : '';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function resolveAssistantTitle(
  message: string,
  ai: WorkersAiBinding | undefined,
  options?: { timeoutMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<string> {
  const fallback = fallbackAssistantTitle(message);
  if (!ai || !fallback) return fallback;
  const timeoutMs = options?.timeoutMs ?? TITLE_TIMEOUT_MS;
  const wait = options?.sleep ?? delay;
  const prompt = message.replace(/\s+/g, ' ').trim().slice(0, 500);
  for (let attempt = 0; attempt < TITLE_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = Promise.resolve(ai.run(ASSISTANT_WORKERS_AI_MODEL, {
      messages: [
        { role: 'system', content: 'Name this chat in 60 characters or fewer. Reply with the title only.' },
        { role: 'user', content: prompt },
      ],
    }, { signal: controller.signal })).catch((error: unknown) => {
      if (controller.signal.aborted) return undefined;
      throw error;
    });
    const timed = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new Error('title timed out'), { status: 504 }));
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([pending, timed]);
      if (controller.signal.aborted) return fallback;
      return titleFromModelText(responseText(response)) ?? fallback;
    } catch (error) {
      if (titleFailureKind(error) !== 'transient' || attempt === TITLE_ATTEMPTS - 1) return fallback;
      await wait(TITLE_BACKOFF_MS[attempt] ?? TITLE_BACKOFF_MS[TITLE_BACKOFF_MS.length - 1]);
    } finally {
      if (timer) clearTimeout(timer);
      void Promise.resolve(pending).catch(() => undefined);
    }
  }
  return fallback;
}

export async function nameInitialAssistantConversation(input: {
  db: Database;
  userId: string;
  conversationId: string;
  requestId: string;
  message: string;
  workersAi?: WorkersAiBinding;
}): Promise<void> {
  let title = '';
  try {
    title = await resolveAssistantTitle(input.message, input.workersAi);
  } catch {
    title = fallbackAssistantTitle(input.message);
  }
  if (!title) return;
  // Title persistence must not fail the assistant turn or surface a model error.
  try {
    await withOrganisationTx(input.db, input.userId, (tx, ctx) => commitInitialAssistantTitle(
      tx,
      ctx.organisationId,
      input.conversationId,
      input.requestId,
      title,
    ));
  } catch {
    return;
  }
}
