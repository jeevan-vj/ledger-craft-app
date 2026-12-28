import { assistantTurnRequestSchema, assistantTurnStatusSchema, chatCompletionRequestSchema, previewAssistantProposalRequestSchema, saveAssistantDraftRequestSchema, saveAssistantExpenseRequestSchema, scanReceiptRequestSchema, type AssistantStreamEvent } from '@ledgercraft/contracts';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { apiError } from '../../http-error';
import type { AppEnv } from '../../types';
import { requireSession } from '../auth/require-session';
import { hashIdempotencyPayload, parseIdempotencyKey } from '../invoices/idempotency';
import { resolveLimits } from './assistant.config';
import { createWorkersAiAssistantModel } from './assistant.workers';
import * as assistantService from './assistant.service';
import { AssistantTurnFailure, AssistantTurnInFlight } from './assistant.service';
import { clientPartsFromQuery, withPartsForClient } from './assistant.compat';
import * as chatService from './chat';
import * as aiService from './scanner';
import * as conversationService from '../conversations/conversations.service';

function wantsAssistantEventStream(c: Context<AppEnv>): boolean {
  return (c.req.header('accept') ?? '').toLowerCase().includes('text/event-stream');
}

function scheduleAssistantWork(c: Context<AppEnv>, work: Promise<void>) {
  const guarded = work.catch(() => undefined);
  try {
    const execution = c.executionCtx;
    if (typeof execution.waitUntil === 'function') {
      execution.waitUntil(guarded);
      return;
    }
  } catch {
    // The Node server has no ExecutionContext. The same promise still runs detached.
  }
  void guarded;
}

export function aiRoutes() {
  const routes = new Hono<AppEnv>();

  for (const prefix of ['', '/api'] as const) {
    routes.post(`${prefix}/ai/receipt-scan`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = scanReceiptRequestSchema.parse(await c.req.json());
      const result = await aiService.scanReceiptForUser(db, user.id, c.get('receiptScanner'), input);
      // Compatibility output only: old installed clients format these fields as numbers.
      // Canonical proposals and all reviewed persistence retain decimal strings.
      return c.json(input.exactAmounts ? result : { ...result, total: result.total === null ? null : Number(result.total), tax: result.tax === null ? null : Number(result.tax), subtotal: result.subtotal === null ? null : Number(result.subtotal), items: result.items.map(item => ({...item, quantity:Number(item.quantity),price:Number(item.price)})) });
    });

    routes.post(`${prefix}/ai/chat`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = chatCompletionRequestSchema.parse(await c.req.json());
      return c.json(await chatService.completeChatForUser(db, user.id, c.get('chatCompleter'), input));
    });

    routes.post(`${prefix}/ai/assistant`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = assistantTurnRequestSchema.parse(await c.req.json());
      const client = clientPartsFromQuery(c.req.query('parts'));
      const configured = c.get('assistant');
      const workersAi = c.get('workersAi');
      const model = configured?.model ?? (workersAi ? createWorkersAiAssistantModel(workersAi) : undefined);
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const idempotency = key ? { key, method: 'POST', path: '/api/ai/assistant', requestHash: hashIdempotencyPayload(input) } : undefined;
      const runtime = { ...configured, model };
      const schedule = (work: Promise<void>) => scheduleAssistantWork(c, work);
      if (wantsAssistantEventStream(c)) {
        const queued: AssistantStreamEvent[] = [];
        let writer: ((event: AssistantStreamEvent) => Promise<void>) | undefined;
        let clientGone = false;
        let chain: Promise<void> = Promise.resolve();
        const emit = (event: AssistantStreamEvent) => {
          chain = chain.then(async () => {
            if (clientGone) return;
            if (!writer) {
              queued.push(event);
              return;
            }
            try {
              await writer(event);
            } catch {
              clientGone = true;
            }
          });
          return chain;
        };
        const turn = assistantService.completeAssistantForUser(
          db, user.id, input, runtime, c.get('capabilities'), c.get('requestId'), idempotency, workersAi, schedule, emit,
        );
        scheduleAssistantWork(c, turn.then(() => undefined, () => undefined));
        return streamSSE(c, async (stream) => {
          const requestSignal = c.req.raw.signal;
          writer = async (event) => {
            if (clientGone || requestSignal.aborted) {
              clientGone = true;
              return;
            }
            let removeAbort: () => void = () => undefined;
            const aborted = new Promise<never>((_, reject) => {
              const fail = () => reject(new Error('The assistant client disconnected.'));
              if (requestSignal.aborted) fail();
              else requestSignal.addEventListener('abort', fail, { once: true });
              removeAbort = () => requestSignal.removeEventListener('abort', fail);
            });
            try {
              await Promise.race([
                stream.writeSSE({ id: String(event.sequence), event: event.type, data: JSON.stringify(withPartsForClient(event, client)) }),
                aborted,
              ]);
            } finally {
              removeAbort();
            }
          };
          chain = chain.then(async () => {
            while (queued.length > 0 && !clientGone) {
              const event = queued.shift();
              if (!event) return;
              try {
                await writer?.(event);
              } catch {
                clientGone = true;
              }
            }
          });
          await chain;
          await turn;
        });
      }
      try {
        const turn = assistantService.completeAssistantForUser(
          db, user.id, input, runtime, c.get('capabilities'), c.get('requestId'), idempotency, workersAi, schedule,
        );
        scheduleAssistantWork(c, turn.then(() => undefined, () => undefined));
        const response = await turn;
        if (response instanceof AssistantTurnInFlight) return c.json(withPartsForClient(assistantTurnStatusSchema.parse(response.status), client));
        if (!response) throw new Error('The assistant returned an unusable response. Nothing was saved.');
        return c.json(withPartsForClient(response, client));
      } catch (error) {
        if (!(error instanceof AssistantTurnFailure)) throw error;
        return c.json({
          error: {
            code: error.code,
            message: error.message,
            requestId: c.get('requestId'),
            conversationId: error.conversationId,
          },
        }, error.status);
      }
    });

    routes.get(`${prefix}/ai/assistant/turns/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      const turnId = z.string().uuid().parse(c.req.param('id'));
      const turn = await assistantService.readAssistantTurnForUser(db, user.id, turnId);
      if (!turn) throw apiError(404, 'NOT_FOUND', 'Turn not found');
      return c.json(withPartsForClient(turn, clientPartsFromQuery(c.req.query('parts'))));
    });

    routes.post(`${prefix}/ai/assistant/turns/:id/cancel`, async (c) => {
      const { db, user } = await requireSession(c);
      const turnId = z.string().uuid().parse(c.req.param('id'));
      const turn = await assistantService.cancelAssistantTurnForUser(db, user.id, turnId);
      if (!turn) throw apiError(404, 'NOT_FOUND', 'Turn not found');
      return c.json(withPartsForClient(turn, clientPartsFromQuery(c.req.query('parts'))));
    });

    routes.get(`${prefix}/ai/assistant/conversations`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await conversationService.listAssistantConversationsForUser(db, user.id));
    });

    routes.post(`${prefix}/ai/assistant/drafts`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = saveAssistantDraftRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const idempotency = key ? { key, method: 'POST', path: '/api/ai/assistant/drafts', requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await assistantService.saveAssistantDraftForUser(
        db, user.id, input, c.get('capabilities'), idempotency, c.get('requestId'),
      ), 201);
    });

    routes.post(`${prefix}/ai/assistant/expenses`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = saveAssistantExpenseRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const idempotency = key ? { key, method: 'POST', path: '/api/ai/assistant/expenses', requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await assistantService.saveAssistantExpenseForUser(
        db, user.id, input, c.get('capabilities'), idempotency, c.get('requestId'),
      ), 201);
    });

    routes.get(`${prefix}/ai/assistant/starters`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await assistantService.assistantStartersForUser(
        db, user.id, c.get('capabilities'), c.get('assistant')?.now ?? new Date(),
      ));
    });

    routes.post(`${prefix}/ai/assistant/proposals/:id/preview`, async (c) => {
      const { db, user } = await requireSession(c);
      const proposalId = z.string().uuid().parse(c.req.param('id'));
      const input = previewAssistantProposalRequestSchema.parse(await c.req.json());
      return c.json(await assistantService.previewAssistantProposalForUser(
        db, user.id, proposalId, input, c.get('capabilities'), resolveLimits(c.get('assistant')).previewPerMinute,
      ));
    });
  }

  return routes;
}
