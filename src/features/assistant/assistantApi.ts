import {
  assistantConversationListResponseSchema,
  assistantStartersResponseSchema,
  assistantTurnRequestSchema,
  assistantTurnResponseSchema,
  assistantTurnStatusSchema,
  errorEnvelopeSchema,
  previewAssistantProposalRequestSchema,
  previewAssistantProposalResponseSchema,
  saveAssistantDraftRequestSchema,
  saveAssistantExpenseRequestSchema,
  type AssistantConversationSummary,
  type AssistantStreamEvent,
  type AssistantSuggestedReply,
  type AssistantTurnRequest,
  type AssistantTurnResponse,
  type AssistantTurnStatus,
  type PreviewAssistantProposalRequest,
  type PreviewAssistantProposalResponse,
  type SaveAssistantDraftRequest,
  type SaveAssistantExpenseRequest,
} from '@ledgercraft/contracts';
import { z } from 'zod';
import { takeAssistantSseEvents } from './assistantStream';

/** Newer reply parts this client can show; the API sends older apps plain text instead. */
const CLIENT_PARTS = 'parts=new_customer,suggested_replies,action_cards';

const savedDraftSchema = z.object({ id: z.string().uuid() });

const USER_MESSAGES = new Set([
  'ASSISTANT_LIMIT',
  'ASSISTANT_TIMEOUT',
  'ASSISTANT_OUTPUT_INVALID',
  'ASSISTANT_FAILED',
  'ASSISTANT_DISABLED',
  'ASSISTANT_UNAVAILABLE',
  'NOT_FOUND',
  'PROPOSAL_INCOMPLETE',
]);

const PREVIEW_MESSAGES = new Set([
  'ASSISTANT_PREVIEW_LIMIT',
  'ASSISTANT_DISABLED',
  'ASSISTANT_UNAVAILABLE',
  'NOT_FOUND',
  'VALIDATION_ERROR',
]);

export class AssistantTurnPending extends Error {
  readonly turnId: string;
  readonly conversationId: string;

  constructor(turnId: string, conversationId: string) {
    super('The assistant turn is still running.');
    this.name = 'AssistantTurnPending';
    this.turnId = turnId;
    this.conversationId = conversationId;
  }
}

export class AssistantApiError extends Error {
  readonly code?: string;
  readonly conversationId?: string;

  constructor(message: string, readonly status: number, code?: string, conversationId?: string) {
    super(message);
    this.name = 'AssistantApiError';
    this.code = code;
    this.conversationId = conversationId;
  }
}

async function failure(response: Response): Promise<AssistantApiError> {
  let code: string | undefined;
  let conversationId: string | undefined;
  let message = 'The assistant could not finish. Nothing was saved.';
  try {
    const body = errorEnvelopeSchema.parse(await response.json());
    code = body.error.code;
    conversationId = body.error.conversationId;
    if (USER_MESSAGES.has(code)) message = body.error.message;
  } catch {
    // A non-envelope body keeps the generic assistant message.
  }
  return new AssistantApiError(message, response.status, code, conversationId);
}

export async function listAssistantConversations(): Promise<AssistantConversationSummary[]> {
  const response = await fetch('/api/ai/assistant/conversations', { credentials: 'include' });
  if (!response.ok) throw await failure(response);
  const parsed = assistantConversationListResponseSchema.safeParse(await response.json());
  if (!parsed.success) return [];
  return parsed.data.conversations;
}

function streamFailureStatus(code: string): number {
  if (code === 'ASSISTANT_TIMEOUT') return 504;
  if (code === 'ASSISTANT_LIMIT') return 429;
  if (code === 'NOT_FOUND') return 404;
  return 502;
}

async function readAssistantEventStream(response: Response, onEvent: (event: AssistantStreamEvent) => void): Promise<AssistantTurnResponse> {
  const decoder = new TextDecoder();
  const reader = response.body?.getReader();
  let rest = '';
  let turn: AssistantTurnResponse | undefined;
  let failed: { code: string; message: string; conversationId?: string } | undefined;
  let started: { turnId: string; conversationId: string } | undefined;
  const apply = (chunk: string, ended: boolean) => {
    const taken = takeAssistantSseEvents(`${rest}${chunk}`, onEvent, ended);
    rest = taken.rest;
    if (taken.response) turn = taken.response;
    if (taken.failure) failed = taken.failure;
    if (taken.started) started = taken.started;
  };
  if (!reader) apply(await response.text(), true);
  else {
    while (true) {
      const step = await reader.read();
      if (step.done) {
        apply(decoder.decode(), true);
        break;
      }
      apply(decoder.decode(step.value, { stream: true }), false);
    }
  }
  if (failed) throw new AssistantApiError(failed.message, streamFailureStatus(failed.code), failed.code, failed.conversationId);
  if (!turn && started) throw new AssistantTurnPending(started.turnId, started.conversationId);
  if (!turn) {
    throw new AssistantApiError('The assistant returned an unusable response. Nothing was saved.', response.status, 'ASSISTANT_OUTPUT_INVALID');
  }
  return turn;
}

export async function askAssistant(
  input: AssistantTurnRequest,
  signal?: AbortSignal,
  idempotencyKey?: string,
  onEvent?: (event: AssistantStreamEvent) => void,
): Promise<AssistantTurnResponse> {
  const response = await fetch(`/api/ai/assistant?${CLIENT_PARTS}`, {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(assistantTurnRequestSchema.parse(input)),
  });
  if (!response.ok) throw await failure(response);
  if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return readAssistantEventStream(response, onEvent ?? (() => undefined));
  }
  const parsed = assistantTurnResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new AssistantApiError('The assistant returned an unusable response. Nothing was saved.', response.status, 'ASSISTANT_OUTPUT_INVALID');
  }
  return parsed.data;
}

export async function getAssistantTurn(turnId: string): Promise<AssistantTurnStatus | null> {
  const response = await fetch(`/api/ai/assistant/turns/${encodeURIComponent(turnId)}?${CLIENT_PARTS}`, { credentials: 'include' });
  if (response.status === 404) return null;
  if (!response.ok) throw await failure(response);
  const parsed = assistantTurnStatusSchema.safeParse(await response.json());
  return parsed.success ? parsed.data : null;
}

export async function cancelAssistantTurn(turnId: string): Promise<AssistantTurnStatus | null> {
  const response = await fetch(`/api/ai/assistant/turns/${encodeURIComponent(turnId)}/cancel?${CLIENT_PARTS}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await failure(response);
  const parsed = assistantTurnStatusSchema.safeParse(await response.json());
  return parsed.success ? parsed.data : null;
}

export async function saveAssistantDraft(input: SaveAssistantDraftRequest, idempotencyKey: string) {
  const response = await fetch('/api/ai/assistant/drafts', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(saveAssistantDraftRequestSchema.parse(input)),
  });
  if (!response.ok) throw await failure(response);
  const parsed = savedDraftSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new AssistantApiError('The draft could not be opened. Nothing else was changed.', response.status);
  }
  return parsed.data;
}

/** Saves the reviewed expense card as a pending expense. The server works out the GST. */
export async function saveAssistantExpense(input: SaveAssistantExpenseRequest, idempotencyKey: string) {
  const response = await fetch('/api/ai/assistant/expenses', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(saveAssistantExpenseRequestSchema.parse(input)),
  });
  if (!response.ok) {
    const error = await failure(response);
    throw new AssistantApiError(error.message.startsWith('The assistant could not finish') ? 'The expense was not saved. Check it and try again.' : error.message, error.status, error.code);
  }
  const parsed = savedDraftSchema.safeParse(await response.json());
  if (!parsed.success) throw new AssistantApiError('The expense could not be confirmed. Check Expenses before trying again.', response.status);
  return parsed.data;
}

/** First taps for an empty chat, chosen from what is open in the business. Null keeps the standard ones. */
export async function getAssistantStarters(): Promise<AssistantSuggestedReply[] | null> {
  const response = await fetch('/api/ai/assistant/starters', { credentials: 'include' });
  if (!response.ok) return null;
  const parsed = assistantStartersResponseSchema.safeParse(await response.json());
  return parsed.success ? parsed.data.replies : null;
}

const UNCONFIRMED = 'The server could not reprice this edit. Totals stay unconfirmed.';

export async function previewAssistantProposal(
  proposalId: string,
  input: PreviewAssistantProposalRequest,
  signal?: AbortSignal,
): Promise<PreviewAssistantProposalResponse> {
  const response = await fetch(`/api/ai/assistant/proposals/${encodeURIComponent(proposalId)}/preview`, {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(previewAssistantProposalRequestSchema.parse(input)),
  });
  if (!response.ok) throw await previewFailure(response);
  const parsed = previewAssistantProposalResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new AssistantApiError(UNCONFIRMED, response.status);
  return parsed.data;
}

async function previewFailure(response: Response): Promise<AssistantApiError> {
  let code: string | undefined;
  let message = UNCONFIRMED;
  try {
    const body = errorEnvelopeSchema.parse(await response.json());
    code = body.error.code;
    if (PREVIEW_MESSAGES.has(code)) message = body.error.message;
  } catch {
    // A non-envelope body keeps the unconfirmed preview message.
  }
  return new AssistantApiError(message, response.status, code);
}
