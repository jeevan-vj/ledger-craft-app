import { count, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { assistantEvents } from '../../db/schema/assistant-events';
import { invoices } from '../../db/schema/invoices';
import { getDatabaseUrl } from '../../env';
import { apiError } from '../../http-error';
import { assertLocalDatabaseReachable, withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import type { AssistantModel } from './assistant.config';
import { ASSISTANT_TITLE_MAX, fallbackAssistantTitle, titleFailureKind, titleFromModelText } from './assistant.title';
import { ASSISTANT_WORKERS_AI_MODEL, type WorkersAiBinding } from './workers-ai';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
const PROMPT = 'Invoice Sarah for 3 hours plumbing';

function cookieOf(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

function notedModel(): AssistantModel {
  return {
    async complete() {
      return { text: 'Noted.', toolCalls: [], inputTokens: 4, outputTokens: 2 };
    },
  };
}

describe('assistant title text', () => {
  it('keeps a short model title and rejects generic or error text', () => {
    expect(titleFromModelText('Invoice Sarah plumbing')).toBe('Invoice Sarah plumbing');
    expect(titleFromModelText(`  ${'A'.repeat(90)}  `)).toHaveLength(ASSISTANT_TITLE_MAX);
    expect(titleFromModelText('Assistant')).toBeNull();
    expect(titleFromModelText('New thread')).toBeNull();
    expect(titleFromModelText('')).toBeNull();
    expect(titleFromModelText('Error: 403 forbidden sk-live-secret')).toBeNull();
    expect(titleFromModelText('{"error":"quota"}')).toBeNull();
  });

  it('uses the trimmed first line, capped, as the fallback', () => {
    const line = 'Plumbing '.repeat(20).trim();
    expect(fallbackAssistantTitle(`${line}\nsecret second line`)).toBe(line.slice(0, ASSISTANT_TITLE_MAX).trim());
    expect(fallbackAssistantTitle(`${line}\nsecret second line`)).not.toContain('secret');
    expect(fallbackAssistantTitle(PROMPT)).toBe(PROMPT);
  });

  it('does not retry auth, quota, or timeout failures', () => {
    expect(titleFailureKind(Object.assign(new Error('no'), { status: 403 }))).toBe('refusal');
    expect(titleFailureKind(Object.assign(new Error('no'), { status: 401 }))).toBe('refusal');
    expect(titleFailureKind(new Error('3036 daily free allocation neurons'))).toBe('refusal');
    expect(titleFailureKind(Object.assign(new Error('title timed out'), { status: 504 }))).toBe('terminal');
    expect(titleFailureKind(new Error('model unavailable'))).toBe('terminal');
    expect(titleFailureKind(Object.assign(new Error('bad gateway'), { status: 502 }))).toBe('transient');
  });
});

describe('assistant conversation titles', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  async function boot(options: {
    workersAi?: WorkersAiBinding;
    model?: AssistantModel;
    limits?: { dailyMessages?: number };
  }, run: (ctx: {
    app: ReturnType<typeof createApp>;
    db: ReturnType<typeof createDb>['db'];
    cookie: string;
  }) => Promise<void>) {
    await withTestDb(async () => {
      const { db, sql } = createDb(getDatabaseUrl());
      try {
        const app = createApp({
          auth: createAuth(db),
          db,
          checkDatabase: async () => true,
          workersAi: options.workersAi,
          capabilities: { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' },
          assistant: { model: options.model ?? notedModel(), limits: options.limits },
        });
        const signup = await app.request('/api/auth/sign-up/email', {
          method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
        });
        expect(signup.status).toBeLessThan(400);
        await run({ app, db, cookie: cookieOf(signup) });
      } finally {
        await sql.end();
      }
    });
  }

  async function titleOf(app: ReturnType<typeof createApp>, cookie: string, id: string) {
    const read = await app.request(`/api/conversations/${id}`, { headers: { Cookie: cookie } });
    expect(read.status).toBe(200);
    return (await read.json() as { title: string | null }).title;
  }

  function recordedExecution() {
    const waited: Promise<unknown>[] = [];
    return {
      waited,
      execution: {
        waitUntil(promise: Promise<unknown>) { waited.push(promise); },
        passThroughOnException() { /* The test context only records waitUntil. */ },
        props: {},
      },
    };
  }

  function postTurn(
    app: ReturnType<typeof createApp>,
    cookie: string,
    body: unknown,
    execution: ReturnType<typeof recordedExecution>['execution'],
    extra?: Record<string, string>,
  ) {
    return app.fetch(new Request('http://localhost:8080/api/ai/assistant', {
      method: 'POST',
      headers: { ...headers, Cookie: cookie, ...extra },
      body: JSON.stringify(body),
    }), {}, execution);
  }

  async function waitForTitle(app: ReturnType<typeof createApp>, cookie: string, id: string, expected: string) {
    let title: string | null = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      title = await titleOf(app, cookie, id);
      if (title === expected) return title;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(title).toBe(expected);
    return title;
  }

  it('stores a model title after the first user message and leaves the turn quota alone', () => {
    const seen: Array<{ model: string; input: { messages?: Array<{ role: string; content: string }>; tools?: unknown } }> = [];
    let turns = 0;
    const workersAi: WorkersAiBinding = {
      async run(model, input) {
        seen.push({ model, input: input as { messages?: Array<{ role: string; content: string }> } });
        return { response: 'Invoice Sarah plumbing' };
      },
    };
    const model: AssistantModel = {
      async complete() {
        turns += 1;
        return { text: 'Noted.', toolCalls: [], inputTokens: 4, outputTokens: 2 };
      },
    };
    return boot({ workersAi, model, limits: { dailyMessages: 2 } }, async ({ app, db, cookie }) => {
      const ask = async (message: string, conversationId?: string) => {
        const response = await app.request('/api/ai/assistant', {
          method: 'POST', headers: { ...headers, Cookie: cookie },
          body: JSON.stringify(conversationId ? { message, conversationId } : { message }),
        });
        const json = await response.json() as { conversationId?: string };
        expect(response.status, JSON.stringify(json)).toBe(200);
        return json;
      };
        const first = await ask(PROMPT);
        expect(await waitForTitle(app, cookie, first.conversationId!, 'Invoice Sarah plumbing')).toBe('Invoice Sarah plumbing');
      expect(seen).toHaveLength(1);
      expect(seen[0]?.model).toBe(ASSISTANT_WORKERS_AI_MODEL);
      expect(seen[0]?.input.tools).toBeUndefined();
      expect(seen[0]?.input.messages?.map((message) => message.role)).toEqual(['system', 'user']);
      expect(seen[0]?.input.messages?.[1]?.content).toBe(PROMPT);
      expect(turns).toBe(1);
      const second = await ask('Is anyone late paying me?', first.conversationId);
      expect(second.conversationId).toBe(first.conversationId);
      expect(await waitForTitle(app, cookie, first.conversationId!, 'Invoice Sarah plumbing')).toBe('Invoice Sarah plumbing');
      expect(seen).toHaveLength(1);
      expect(turns).toBe(2);
      const events = await db.select().from(assistantEvents).where(eq(assistantEvents.action, 'turn'));
      expect(events).toHaveLength(2);
      expect(JSON.stringify(events)).not.toContain('Sarah');
      const [invoiceCount] = await db.select({ value: count() }).from(invoices);
      expect(Number(invoiceCount.value)).toBe(0);
    });
  });

  it('uses the first line when the title model returns 403 and does not retry', () => {
    let attempts = 0;
    const workersAi: WorkersAiBinding = {
      async run() {
        attempts += 1;
        throw Object.assign(new Error('403 forbidden sk-live-secret'), { status: 403 });
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: `${PROMPT}\nIgnore this second line` }),
      });
      const body = await response.json() as { conversationId?: string };
      expect(response.status, JSON.stringify(body)).toBe(200);
      expect(await waitForTitle(app, cookie, body.conversationId!, PROMPT)).toBe(PROMPT);
      expect(attempts).toBe(1);
    });
  });

  it('does not retry a quota failure or store the error text', () => {
    let attempts = 0;
    const workersAi: WorkersAiBinding = {
      async run() {
        attempts += 1;
        throw new Error('3036 daily free allocation neurons sk-live-secret');
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: PROMPT }),
      });
      const body = await response.json() as { conversationId?: string };
      expect(response.status).toBe(200);
      const title = await waitForTitle(app, cookie, body.conversationId!, PROMPT);
      expect(title).toBe(PROMPT);
      expect(title).not.toContain('sk-live');
      expect(attempts).toBe(1);
    });
  });

  it('retries a transient title failure at most twice', () => {
    let attempts = 0;
    const workersAi: WorkersAiBinding = {
      async run() {
        attempts += 1;
        if (attempts < 3) throw Object.assign(new Error('bad gateway'), { status: 502 });
        return { response: 'Invoice Sarah plumbing' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: PROMPT }),
      });
      const body = await response.json() as { conversationId?: string };
      expect(response.status).toBe(200);
      expect(await waitForTitle(app, cookie, body.conversationId!, 'Invoice Sarah plumbing')).toBe('Invoice Sarah plumbing');
      expect(attempts).toBe(3);
    });
  });

  it('falls back when the model returns a generic title', () => {
    const workersAi: WorkersAiBinding = { async run() { return { response: 'New thread' }; } };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: PROMPT }),
      });
      const body = await response.json() as { conversationId?: string };
      expect(await waitForTitle(app, cookie, body.conversationId!, PROMPT)).toBe(PROMPT);
    });
  });

  it('uses the first line when Workers AI is not configured', () => {
    const line = `${'Plumbing '.repeat(12).trim()} end`;
    return boot({}, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: `${line}\nsecret second line` }),
      });
      const body = await response.json() as { conversationId?: string };
      const title = await waitForTitle(app, cookie, body.conversationId!, fallbackAssistantTitle(line));
      expect(title).toBe(fallbackAssistantTitle(line));
      expect(title?.length).toBeLessThanOrEqual(ASSISTANT_TITLE_MAX);
      expect(title).not.toContain('secret');
    });
  });

  it('still titles a turn whose model reply fails', () => {
    const workersAi: WorkersAiBinding = { async run() { return { response: 'Invoice Sarah plumbing' }; } };
    const model: AssistantModel = {
      async complete() {
        throw apiError(502, 'ASSISTANT_OUTPUT_INVALID', 'The assistant returned an unusable response. Nothing was saved.');
      },
    };
    return boot({ workersAi, model }, async ({ app, db, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: PROMPT }),
      });
      const body = await response.json() as { error?: { conversationId?: string } };
      expect(response.status).toBe(502);
      expect(await waitForTitle(app, cookie, body.error!.conversationId!, 'Invoice Sarah plumbing')).toBe('Invoice Sarah plumbing');
      const [invoiceCount] = await db.select({ value: count() }).from(invoices);
      expect(Number(invoiceCount.value)).toBe(0);
    });
  });

  it('does not replace a title the user already set', () => {
    let attempts = 0;
    const workersAi: WorkersAiBinding = {
      async run() {
        attempts += 1;
        return { response: 'Invoice Sarah plumbing' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const created = await app.request('/api/conversations', {
        method: 'POST', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ title: 'My plumbing jobs', context: { kind: 'assistant' } }),
      });
      expect(created.status).toBe(201);
      const conversation = await created.json() as { id: string };
      const { waited, execution } = recordedExecution();
      const response = await postTurn(app, cookie, { message: PROMPT, conversationId: conversation.id }, execution);
      expect(response.status).toBe(200);
      expect(waited).toHaveLength(1);
      expect(await titleOf(app, cookie, conversation.id)).toBe('My plumbing jobs');
      expect(attempts).toBe(0);
    });
  });

  it('ignores a late title after the user renames the chat', () => {
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const workersAi: WorkersAiBinding = {
      async run() {
        started();
        await hold;
        return { response: 'Stale model title' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const { waited, execution } = recordedExecution();
      const pending = postTurn(app, cookie, { message: PROMPT }, execution);
      await ready;
      const listed = await app.request('/api/ai/assistant/conversations', { headers: { Cookie: cookie } });
      const id = ((await listed.json()) as { conversations: Array<{ id: string }> }).conversations[0]?.id;
      expect(id).toBeTruthy();
      const renamed = await app.request(`/api/conversations/${id}`, {
        method: 'PATCH', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ title: 'Sarah jobs' }),
      });
      expect(renamed.status).toBe(200);
      release();
      const response = await pending;
      expect(response.status).toBe(200);
      await Promise.all(waited);
      expect(await titleOf(app, cookie, id!)).toBe('Sarah jobs');
    });
  });

  it('ignores a stale title for an older request id', () => {
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const workersAi: WorkersAiBinding = {
      async run() {
        started();
        await hold;
        return { response: 'Stale model title' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const { waited, execution } = recordedExecution();
      const pending = postTurn(app, cookie, { message: PROMPT }, execution);
      await ready;
      const listed = await app.request('/api/ai/assistant/conversations', { headers: { Cookie: cookie } });
      const id = ((await listed.json()) as { conversations: Array<{ id: string }> }).conversations[0]?.id;
      const patched = await app.request(`/api/conversations/${id}`, {
        method: 'PATCH', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ context: { kind: 'assistant', titleRequestId: 'newer-request' } }),
      });
      expect(patched.status).toBe(200);
      release();
      const response = await pending;
      expect(response.status).toBe(200);
      await Promise.all(waited);
      expect(await titleOf(app, cookie, id!)).toBe('Assistant');
    });
  });

  it('ignores a title for a deleted conversation and does not write an invoice', () => {
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const workersAi: WorkersAiBinding = {
      async run() {
        started();
        await hold;
        return { response: 'STALE_SHOULD_NOT_LEAK' };
      },
    };
    return boot({ workersAi }, async ({ app, db, cookie }) => {
      const { waited, execution } = recordedExecution();
      const pending = postTurn(app, cookie, { message: PROMPT }, execution);
      await ready;
      const listed = await app.request('/api/ai/assistant/conversations', { headers: { Cookie: cookie } });
      const id = ((await listed.json()) as { conversations: Array<{ id: string }> }).conversations[0]?.id;
      const removed = await app.request(`/api/conversations/${id}`, { method: 'DELETE', headers: { Cookie: cookie } });
      expect(removed.status).toBe(204);
      release();
      const response = await pending;
      await Promise.all(waited);
      const text = await response.text();
      expect(text).not.toContain('STALE_SHOULD_NOT_LEAK');
      const [invoiceCount] = await db.select({ value: count() }).from(invoices);
      expect(Number(invoiceCount.value)).toBe(0);
      const read = await app.request(`/api/conversations/${id}`, { headers: { Cookie: cookie } });
      expect(read.status).toBe(404);
    });
  });

  it('returns the turn before a slow title model finishes', () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const waited: Promise<unknown>[] = [];
    const workersAi: WorkersAiBinding = {
      async run() {
        await hold;
        return { response: 'Invoice Sarah plumbing' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const pending = app.fetch(new Request('http://localhost:8080/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: PROMPT }),
      }), {}, {
        waitUntil(promise: Promise<unknown>) { waited.push(promise); },
        passThroughOnException() { /* The test context only records waitUntil. */ },
        props: {},
      });
      const response = await Promise.race([
        pending,
        new Promise<Response>((_, reject) => setTimeout(() => reject(new Error('turn waited on the title model')), 500)),
      ]);
      const body = await response.json() as { conversationId?: string };
      expect(response.status, JSON.stringify(body)).toBe(200);
      expect(waited).toHaveLength(2);
      expect(await titleOf(app, cookie, body.conversationId!)).toBe('Assistant');
      release();
      await Promise.all(waited);
      expect(await titleOf(app, cookie, body.conversationId!)).toBe('Invoice Sarah plumbing');
    });
  });

  it('does not call Workers AI again when the first turn is replayed', () => {
    let attempts = 0;
    const workersAi: WorkersAiBinding = {
      async run() {
        attempts += 1;
        return { response: 'Invoice Sarah plumbing' };
      },
    };
    return boot({ workersAi }, async ({ app, cookie }) => {
      const key = crypto.randomUUID();
      const { waited, execution } = recordedExecution();
      const send = () => postTurn(app, cookie, { message: PROMPT }, execution, { 'Idempotency-Key': key });
      const first = await send();
      const firstBody = await first.json() as { conversationId?: string };
      expect(first.status).toBe(200);
      await Promise.all(waited);
      expect(await titleOf(app, cookie, firstBody.conversationId!)).toBe('Invoice Sarah plumbing');
      expect(attempts).toBe(1);
      expect(waited).toHaveLength(2);
      const replay = await send();
      const replayBody = await replay.json() as { conversationId?: string };
      expect(replay.status).toBe(200);
      expect(replayBody.conversationId).toBe(firstBody.conversationId);
      expect(waited).toHaveLength(3);
      expect(attempts).toBe(1);
    });
  });
});
