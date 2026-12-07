import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ProposalDraft, DraftLine } from './proposalDraft';

export const PROPOSAL_EDITS_VERSION = 1;
export const PROPOSAL_EDITS_DEBOUNCE_MS = 300;

export type ProposalEditsScope = {
  userId: string;
  organisationId: string;
  proposalId: string;
};

export function proposalEditsKey(userId: string, organisationId: string, proposalId: string): string {
  return `ledgercraft.assistant.proposal-edits.v1.${userId}.${organisationId}.${proposalId}`;
}

function isLine(value: unknown): value is DraftLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as DraftLine;
  return typeof line.description === 'string'
    && typeof line.quantity === 'string'
    && typeof line.rate === 'string'
    && (line.unit === null || typeof line.unit === 'string')
    && (line.itemId === null || typeof line.itemId === 'string');
}

function isDraft(value: unknown): value is ProposalDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as ProposalDraft;
  return (draft.customerId === null || typeof draft.customerId === 'string')
    && (draft.customerName === null || typeof draft.customerName === 'string')
    && typeof draft.issueDate === 'string'
    && typeof draft.dueDate === 'string'
    && (draft.taxInclusive === null || typeof draft.taxInclusive === 'boolean')
    && typeof draft.taxRate === 'string'
    && typeof draft.notes === 'string'
    && Array.isArray(draft.lines)
    && draft.lines.every(isLine);
}

export function proposalLineSignature(lines: { description: string }[]): string {
  return `${lines.length}:${lines.map((line) => line.description).join('\u001f')}`;
}

export function encodeProposalEdits(scope: ProposalEditsScope, draft: ProposalDraft, lineSignature?: string): string {
  return JSON.stringify({
    version: PROPOSAL_EDITS_VERSION,
    userId: scope.userId,
    organisationId: scope.organisationId,
    proposalId: scope.proposalId,
    lineSignature,
    draft,
  });
}

export function decodeProposalEdits(raw: string | null, scope: ProposalEditsScope, expectedLineSignature?: string): ProposalDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      userId?: unknown;
      organisationId?: unknown;
      proposalId?: unknown;
      lineSignature?: unknown;
      draft?: unknown;
    };
    if (parsed.version !== PROPOSAL_EDITS_VERSION) return null;
    if (parsed.userId !== scope.userId || parsed.organisationId !== scope.organisationId || parsed.proposalId !== scope.proposalId) return null;
    if (expectedLineSignature !== undefined && parsed.lineSignature !== expectedLineSignature) return null;
    return isDraft(parsed.draft) ? parsed.draft : null;
  } catch {
    return null;
  }
}

export async function readProposalEdits(scope: ProposalEditsScope, expectedLineSignature?: string): Promise<ProposalDraft | null> {
  const raw = await AsyncStorage.getItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId));
  return decodeProposalEdits(raw, scope, expectedLineSignature);
}

export async function writeProposalEdits(scope: ProposalEditsScope, draft: ProposalDraft, lineSignature?: string): Promise<void> {
  await AsyncStorage.setItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId), encodeProposalEdits(scope, draft, lineSignature));
}

export async function clearProposalEdits(scope: ProposalEditsScope): Promise<void> {
  await AsyncStorage.removeItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId));
}
