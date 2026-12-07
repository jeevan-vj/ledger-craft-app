import {
  assistantConversationListResponseSchema,
  assistantPartSchema,
  assistantTurnRequestSchema,
  assistantTurnResponseSchema,
  conversationSchema,
  invoiceSchema,
  previewAssistantProposalRequestSchema,
  previewAssistantProposalResponseSchema,
  saveAssistantDraftRequestSchema,
  type AssistantConversationSummary,
  type AssistantPart,
  type AssistantTurnRequest,
  type ConversationDto,
  type AssistantTurnResponse,
  type PreviewAssistantProposalRequest,
  type PreviewAssistantProposalResponse,
  type SaveAssistantDraftRequest,
} from '@ledgercraft/contracts';
import { z } from 'zod';
import { apiRequest, AuthApiError } from '@/features/auth/api/http';

const savedDraftSchema = invoiceSchema.pick({ id: true, status: true });

export type SavedAssistantDraft = { id: string; status: string };

export async function askAssistant(input: AssistantTurnRequest, signal?: AbortSignal, idempotencyKey?: string): Promise<AssistantTurnResponse> {
  const body = assistantTurnRequestSchema.parse(input);
  const response = await apiRequest<unknown>('/api/ai/assistant', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
    ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
  });
  return assistantTurnResponseSchema.parse(response);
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
