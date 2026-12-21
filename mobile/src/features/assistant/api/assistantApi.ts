import {
  assistantConversationListResponseSchema,
  assistantPartSchema,
  assistantTurnRequestSchema,
  assistantTurnResponseSchema,
  assistantTurnStatusSchema,
  conversationSchema,
  invoiceSchema,
  previewAssistantProposalRequestSchema,
  previewAssistantProposalResponseSchema,
  saveAssistantDraftRequestSchema,
  type AssistantConversationSummary,
  type AssistantPart,
  type AssistantStreamEvent,
  type AssistantTurnRequest,
  type ConversationDto,
  type AssistantTurnResponse,
  type AssistantTurnStatus,
  type PreviewAssistantProposalRequest,
  type PreviewAssistantProposalResponse,
  type SaveAssistantDraftRequest,
} from '@ledgercraft/contracts';
import { z } from 'zod';
import { apiFetch, apiRequest, AuthApiError, rejectFailedResponse } from '@/features/auth/api/http';
import { takeAssistantSseEvents } from '@/features/assistant/model/assistantStream';

/** Newer reply parts this client can show; the API sends older apps plain text instead. */
const CLIENT_PARTS = 'parts=new_customer,suggested_replies';

const savedDraftSchema = invoiceSchema.pick({ id: true, status: true });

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

export type SavedAssistantDraft = { id: string; status: string };

function streamFailureStatus(code: string): number {
  if (code === 'ASSISTANT_TIMEOUT') return 504;
  if (code === 'ASSISTANT_LIMIT') return 429;
  if (code === 'NOT_FOUND') return 404;
  return 502;
}

async function readAssistantEventStream(response: Response, onEvent: (event: AssistantStreamEvent) => void): Promise<AssistantTurnResponse> {
  const decoder = new TextDecoder();
  const reader = response.body?.getReader?.();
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
  if (failed) throw new AuthApiError(failed.message, streamFailureStatus(failed.code), failed.code, undefined, failed.conversationId);
  if (!turn && started) throw new AssistantTurnPending(started.turnId, started.conversationId);
  if (!turn) {
    throw new AuthApiError('The assistant returned an unusable response. Nothing was saved.', response.status, 'ASSISTANT_OUTPUT_INVALID');
  }
  return turn;
}

export async function askAssistant(
  input: AssistantTurnRequest,
  signal?: AbortSignal,
  idempotencyKey?: string,
  onEvent?: (event: AssistantStreamEvent) => void,
): Promise<AssistantTurnResponse> {
  const body = assistantTurnRequestSchema.parse(input);
  const response = await apiFetch(`/api/ai/assistant?${CLIENT_PARTS}`, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
    headers: {
      Accept: 'text/event-stream',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
  });
  if (!response.ok) await rejectFailedResponse(response);
  if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return readAssistantEventStream(response, onEvent ?? (() => undefined));
  }
  return assistantTurnResponseSchema.parse(await response.json());
}

export async function getAssistantTurn(turnId: string): Promise<AssistantTurnStatus | null> {
  try {
    return assistantTurnStatusSchema.parse(await apiRequest<unknown>(`/api/ai/assistant/turns/${encodeURIComponent(turnId)}?${CLIENT_PARTS}`));
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) return null;
    throw error;
  }
}

export async function cancelAssistantTurn(turnId: string): Promise<AssistantTurnStatus | null> {
  try {
    return assistantTurnStatusSchema.parse(await apiRequest<unknown>(`/api/ai/assistant/turns/${encodeURIComponent(turnId)}/cancel?${CLIENT_PARTS}`, {
      method: 'POST',
      body: '{}',
    }));
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) return null;
    throw error;
  }
}

export async function saveAssistantDraft(input: SaveAssistantDraftRequest, idempotencyKey: string): Promise<SavedAssistantDraft> {
  const body = saveAssistantDraftRequestSchema.parse(input);
  const response = await apiRequest<unknown>('/api/ai/assistant/drafts', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body),
  });
  return savedDraftSchema.parse(response);
}

export async function listAssistantConversations(): Promise<AssistantConversationSummary[]> {
  const response = await apiRequest<unknown>('/api/ai/assistant/conversations');
  return assistantConversationListResponseSchema.parse(response).conversations;
}

export async function getAssistantConversation(id: string): Promise<ConversationDto | null> {
  try {
    return conversationSchema.parse(await apiRequest<unknown>(`/api/conversations/${encodeURIComponent(id)}`));
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) return null;
    throw error;
  }
}

export async function deleteAssistantConversation(id: string): Promise<void> {
  await apiRequest<unknown>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function partsFromMetadata(metadata: unknown, fallback: string): AssistantPart[] {
  const parsed = z.array(assistantPartSchema).min(1).safeParse(
    metadata && typeof metadata === 'object' ? (metadata as { parts?: unknown }).parts : undefined,
  );
  return parsed.success ? parsed.data : [{ type: 'text', text: fallback }];
}

export async function previewAssistantProposal(
  proposalId: string,
  input: PreviewAssistantProposalRequest,
  signal?: AbortSignal,
): Promise<PreviewAssistantProposalResponse> {
  const body = previewAssistantProposalRequestSchema.parse(input);
  const response = await apiRequest<unknown>(`/api/ai/assistant/proposals/${encodeURIComponent(proposalId)}/preview`, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
  return previewAssistantProposalResponseSchema.parse(response);
}
